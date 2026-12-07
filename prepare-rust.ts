import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { validatePreparationConfig, mergeCargoVendorConfig } from "./cargo-workspace";
import { capture } from "./runtime";
import { PLATFORM } from "./platform";
import { PREPARATION_BUDGET, preparationFailure, type PreparationState } from "./preparation-diagnostics";
import { preparationProgress, type PreparationProgress } from "./preparation-progress";

export const PREPARE_SCRIPT = `set -eu
printf 'BugsBuddy preparation: copying source into isolated workspace\\n' >&2
cp -R /source/. /workspace/
cd /workspace
mkdir -p .cargo
for config in config config.toml; do
  if [ -f "/prepared/preparation-$config" ]; then cp "/prepared/preparation-$config" ".cargo/$config"; fi
done
printf 'BugsBuddy preparation: resolving and downloading dependencies; no compilation\\n' >&2
if [ -f Cargo.lock ]; then
  cargo vendor --locked --respect-source-config /prepared/vendor > /prepared/vendor-config.toml
else
  cargo vendor --respect-source-config /prepared/vendor > /prepared/vendor-config.toml
fi
if [ -f Cargo.lock ]; then cp Cargo.lock /prepared/Cargo.lock; fi
`;
export const PREPARE_FLAGS = ["--platform", PLATFORM, "--pull=never", "--network=bridge", "--read-only",
  "--security-opt=no-new-privileges", "--cap-drop=ALL", "--cpus=1", "--memory=2g", "--memory-swap=2g",
  "--pids-limit=128", "--user", "1000:1000", "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=128m",
  "--tmpfs", "/cargo-cache:rw,noexec,nosuid,nodev,size=512m,mode=1777",
  "--tmpfs", "/workspace:rw,noexec,nosuid,nodev,size=1g,mode=1777"];

export async function cargoInputsIdentity(root: string) {
  const hash = createHash("sha256");
  let entries = 0;
  const visit = async (dir: string) => {
    for (const entry of (await fs.readdir(path.join(root, dir), { withFileTypes: true })).sort((a,b) => a.name.localeCompare(b.name))) {
      if (++entries > 40000) throw new Error("Cargo input traversal exceeded its entry budget.");
      if (entry.isSymbolicLink() || ["vendor", "target", ".git", "node_modules"].includes(entry.name)) continue;
      const relative = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) await visit(relative);
      else if (entry.isFile() && (["Cargo.toml", "Cargo.lock", "rust-toolchain", "rust-toolchain.toml"].includes(entry.name) || /^\.cargo\/config(\.toml)?$/.test(relative))) {
        const data = await fs.readFile(path.join(root, relative));
        hash.update(relative + "\0" + data.length + "\0").update(data);
      }
    }
  };
  await visit("");
  return hash.digest("hex");
}

export async function copyDependencyBundle(source: string, destination: string) {
  await fs.mkdir(destination, { recursive: true });
  for (const file of ["Cargo.lock", ".cargo/config", ".cargo/config.toml", "vendor"]) {
    const full = path.join(source, file);
    if (!await fs.stat(full).then(() => true, () => false)) continue;
    await fs.mkdir(path.dirname(path.join(destination, file)), { recursive: true });
    await fs.cp(full, path.join(destination, file), { recursive: true });
  }
}

export async function dependencyIdentity(root: string) {
  const hash = createHash("sha256");
  let bytes = 0, entries = 0;
  const visit = async (relative: string) => {
    const file = path.join(root, relative);
    const stat = await fs.lstat(file).catch(() => null);
    if (!stat) return;
    if (++entries > 60000 || stat.isSymbolicLink()) throw new Error("Dependency identity exceeds its entry budget or contains a symbolic link.");
    if (stat.isDirectory()) { for (const name of (await fs.readdir(file)).sort()) await visit(path.posix.join(relative, name)); }
    else {
      bytes += stat.size;
      if (!stat.isFile() || bytes > 500 * 1024 * 1024) throw new Error("Prepared dependencies exceed 500 MiB or contain non-regular files.");
      const data = await fs.readFile(file);
      hash.update(relative + "\0" + data.length + "\0").update(data);
    }
  };
  for (const file of ["Cargo.lock", ".cargo/config", ".cargo/config.toml", "vendor"]) await visit(file);
  return hash.digest("hex");
}

/** Merge only emitted Cargo source replacements; preserve existing build/toolchain configuration. */
export async function mergeVendorConfig(root: string, text: string) {
  return mergeCargoVendorConfig(root, text);
}

export async function prepareRust(root: string, output: string, imageId: string, run = capture, diagnosticsFile?: string,
  onProgress?: PreparationProgress) {
  const progress = preparationProgress(onProgress);
  let success = false;
  try {
    const configurations = await validatePreparationConfig(root);
    await fs.mkdir(output, { mode: 0o777 });
    await fs.chmod(output, 0o777);
    for (const config of configurations) await fs.writeFile(path.join(output, `preparation-${config.name}`), config.text, { mode: 0o644 });
    const name = `bugsbuddy-prepare-${randomUUID()}`;
    // Retain the stopped container just long enough to inspect OOMKilled; the
    // finally block removes it on both success and failure.
    const args = ["run", "--init", "--name", name, ...PREPARE_FLAGS,
      "--mount", `type=bind,src=${root},dst=/source,readonly`,
      "--mount", `type=bind,src=${output},dst=/prepared`,
      "--workdir", "/workspace", "--entrypoint", "/bin/sh",
      "--env", "RUSTUP_TOOLCHAIN=nightly-2026-08-21", "--env", "RUSTUP_AUTO_INSTALL=0",
      "--env", "CARGO_NET_OFFLINE=false", "--env", "CARGO_HOME=/cargo-cache", imageId, "-eu", "-c", PREPARE_SCRIPT];
    let result: Awaited<ReturnType<typeof capture>>;
    const state: PreparationState = { oomKilled: null, error: "" };
    try {
      result = await run(args, PREPARATION_BUDGET.timeoutMs, name, progress.observe);
      try {
        const inspected = await run(["inspect", "--format", "{{json .State}}", name], 8000);
        if (inspected.code === 0) {
          const parsed = JSON.parse(inspected.stdout);
          state.oomKilled = typeof parsed.OOMKilled === "boolean" ? parsed.OOMKilled : null;
          state.error = typeof parsed.Error === "string" ? parsed.Error : "";
        }
      } catch { /* Missing Docker state is uncertainty, not proof of OOM. */ }
      if (diagnosticsFile) {
        await fs.writeFile(diagnosticsFile, JSON.stringify({
          schemaVersion: 1, stage: "dependency_preparation", command: "cargo vendor",
          budget: PREPARATION_BUDGET,
          ...result, dockerState: state,
        }, null, 2), { mode: 0o600, flag: "wx" });
      }
    } finally {
      await run(["rm", "-f", name], 8000).catch(() => {});
    }
    if (result.code !== 0 || result.timedOut || result.interrupted || result.outputLimit) {
      throw new Error(preparationFailure(result, state) +
        (diagnosticsFile ? "\nFull captured preparation diagnostics are saved locally as preparation-diagnostics.json beside report.json; inspect before sharing." : ""));
    }
    progress.saving();
    await dependencyIdentity(output);
    const config = await fs.readFile(path.join(output, "vendor-config.toml"), "utf8");
    await mergeVendorConfig(root, config);
    if (await fs.stat(path.join(output, "vendor")).then(() => true, () => false))
      await fs.cp(path.join(output, "vendor"), path.join(root, "vendor"), { recursive: true });
    const lock = await fs.readFile(path.join(output, "Cargo.lock")).catch(() => null);
    if (lock) await fs.writeFile(path.join(root, "Cargo.lock"), lock, { mode: 0o600 });
    const identity = await dependencyIdentity(root);
    success = true;
    return identity;
  } finally {
    progress.finish(success);
  }
}
