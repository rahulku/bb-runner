import { promises as fs, constants } from "node:fs";
import path from "node:path";
import { parse, stringify } from "smol-toml";
import { sourcePathStatus } from "./source-prerequisites";

/** Identity hints only: workspace/inherited or invalid versions must abstain. */
export function rootCargoIdentity(text: string): { name: unknown; release: unknown } | null {
  try {
    const cargo = parse(text) as { package?: { name?: unknown; version?: unknown }; workspace?: unknown };
    return cargo.workspace || !cargo.package ? null : { name: cargo.package.name, release: cargo.package.version };
  } catch { return null; }
}

export type CargoPackage = {
  name: string; manifest: string; library: boolean; procMacro: boolean;
  buildScript: boolean; features: string[];
};
export type CargoInventory = {
  workspace: boolean; packages: CargoPackage[]; toolchain: string | null;
  locked: boolean; warnings: string[]; sourceBlockers?: string[];
};
const SKIP = new Set([".git", "vendor", "target", "node_modules", ".bugsbuddy", "dist"]);
async function readToml(root: string, relative: string): Promise<Record<string, any>> {
  const base = await fs.realpath(root);
  const candidate = path.resolve(base, relative);
  const real = await fs.realpath(candidate);
  if (!real.startsWith(base + path.sep) || real !== candidate) throw new Error(`Cargo inspection refused an external or symbolic path: ${relative}`);
  const file = await fs.open(real, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 65536) throw new Error(`Cargo manifest/config exceeds the 64 KiB limit: ${relative}`);
    return parse(await file.readFile("utf8"));
  } finally { await file.close(); }
}
const exists = async (root: string, file: string) => fs.lstat(path.join(root, file)).then(s => s.isFile() && !s.isSymbolicLink(), () => false);
function glob(pattern: string, value: string) {
  if (pattern.startsWith("/") || pattern.split("/").includes("..")) throw new Error("Workspace members outside the source snapshot are not supported.");
  if (/[\[\]{}\\]/.test(pattern)) throw new Error("This workspace glob needs Cargo metadata; choose an explicit supported workspace layout.");
  const regex = pattern.replace(/\/+$/, "").split("/").map(p =>
    p === "**" ? ".*" : p.split("").map(c => c === "*" ? "[^/]*" : c === "?" ? "[^/]" : c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("")).join("/");
  return new RegExp(`^${regex}$`).test(value);
}

/** Bounded, read-only inventory. Cargo's later isolated metadata pass is authoritative. */
export async function inspectCargo(root: string): Promise<CargoInventory> {
  const manifest = await readToml(root, "Cargo.toml");
  const warnings: string[] = [];
  const manifests = ["Cargo.toml"];
  let entries = 0;
  async function visit(dir: string, depth: number) {
    if (depth > 16) throw new Error("Cargo workspace inspection exceeded the depth limit.");
    for (const entry of await fs.readdir(path.join(root, dir), { withFileTypes: true })) {
      if (++entries > 20000) throw new Error("Cargo workspace inspection exceeded 20,000 entries.");
      if (entry.isSymbolicLink() || SKIP.has(entry.name)) continue;
      const relative = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) await visit(relative, depth + 1);
      else if (entry.isFile() && entry.name === "Cargo.toml" && dir &&
        (manifest.workspace?.members ?? []).some((m: string) => glob(m, dir)) &&
        !(manifest.workspace?.exclude ?? []).some((m: string) => glob(m, dir))) {
        if (manifests.length >= 256) throw new Error("Cargo workspace inspection exceeded 256 manifests.");
        manifests.push(relative);
      }
    }
  }
  if (manifest.workspace) await visit("", 0);
  const packages: CargoPackage[] = [];
  const sourceBlockers = await inspectCargoPaths(root, manifests, manifest);
  const members: string[] = manifest.workspace?.members ?? [];
  const excluded: string[] = manifest.workspace?.exclude ?? [];
  if (![...members, ...excluded].every(m => typeof m === "string")) throw new Error("Workspace member patterns must be strings.");
  for (const relative of manifests.sort()) {
    const dir = path.posix.dirname(relative);
    if (relative !== "Cargo.toml" && (!members.some(m => glob(m, dir)) || excluded.some(m => glob(m, dir)))) continue;
    const m = relative === "Cargo.toml" ? manifest : await readToml(root, relative);
    if (!m.package) continue;
    const name = m.package.name;
    if (typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(name)) throw new Error(`Unsupported Cargo package name in ${relative}`);
    const procMacro = m.lib?.["proc-macro"] === true;
    const library = Boolean(m.lib) || await exists(root, path.posix.join(dir, "src/lib.rs"));
    const buildScript = typeof m.package.build === "string" || (m.package.build !== false && await exists(root, path.posix.join(dir, "build.rs")));
    packages.push({ name, manifest: relative, library, procMacro, buildScript, features: Object.keys(m.features ?? {}).slice(0, 100) });
  }
  if (manifest.workspace) warnings.push("Static workspace member inventory is provisional; offline Cargo metadata validates membership and path dependencies before checking.");
  let toolchain: string | null = null;
  if (await exists(root, "rust-toolchain.toml")) toolchain = (await readToml(root, "rust-toolchain.toml")).toolchain?.channel ?? null;
  else if (await exists(root, "rust-toolchain")) toolchain = (await fs.readFile(path.join(root, "rust-toolchain"), "utf8")).slice(0, 200).trim();
  if (toolchain) warnings.push(`Repository requests toolchain ${String(toolchain).slice(0, 200)}. Checking uses the recorded pinned Kani toolchain; compatibility is not established by inspection.`);
  return { workspace: Boolean(manifest.workspace), packages, toolchain: typeof toolchain === "string" ? toolchain.slice(0, 200) : null,
    locked: await exists(root, "Cargo.lock"), warnings, sourceBlockers };
}

/** Resolve all declared local paths, including optional/target/dev and transitive
 * dependencies, without Cargo metadata, downloads, build scripts or credentials. */
async function inspectCargoPaths(root: string, manifests: string[], workspace: Record<string, any>) {
  const blockers: string[] = [];
  const queue = [...manifests], seen = new Set<string>();
  let declarations = 0;
  const report = (manifest: string, label: string, target: string, reason: string) => {
    blockers.push(`Unresolved local Cargo path ${JSON.stringify(target)} (${reason}), declared by ${label} in ${JSON.stringify(manifest)}. ` +
      "Restore the dependency's Cargo.toml and source at that path (initialize its owning submodule only after reviewing it and consenting), or correct the manifest. " +
      "Paths must be regular, non-symbolic source inside the selected repository snapshot. Registry downloads or credentials will not fix this local path. Rerun readiness before dependency preparation.");
  };
  while (queue.length) {
    const relative = queue.shift()!;
    if (seen.has(relative)) continue;
    if (seen.size >= 256) throw new Error("Cargo local dependency inspection exceeded 256 manifests.");
    seen.add(relative);
    const manifest = relative === "Cargo.toml" ? workspace : await readToml(root, relative);
    const dir = path.posix.dirname(relative);
    async function dependency(value: unknown, label: string) {
      if (!value || typeof value !== "object") return;
      const dependency = value as Record<string, unknown>;
      if (!("path" in dependency)) return;
      if (++declarations > 2048) throw new Error("Cargo local dependency inspection exceeded 2,048 paths.");
      if (typeof dependency.path !== "string") throw new Error(`Invalid local Cargo path for ${label} in ${relative}.`);
      const target = path.posix.normalize(path.posix.join(dir, dependency.path));
      if (path.isAbsolute(dependency.path) || /[\x00-\x1f\\]/.test(dependency.path)) {
        report(relative, label, dependency.path, "outside or unsupported snapshot path"); return;
      }
      const cargo = path.posix.join(target, "Cargo.toml");
      const problem = await sourcePathStatus(root, cargo, "file");
      if (problem) report(relative, label, cargo, problem);
      else queue.push(cargo);
    }
    async function table(value: unknown, label: string) {
      if (!value || typeof value !== "object") return;
      for (const [name, dep] of Object.entries(value)) await dependency(dep, `${label}.${name}`);
    }
    for (const key of ["dependencies", "dev-dependencies", "build-dependencies"]) await table(manifest[key], key);
    await table(manifest.workspace?.dependencies, "workspace.dependencies");
    for (const [target, config] of Object.entries(manifest.target ?? {})) {
      for (const key of ["dependencies", "dev-dependencies", "build-dependencies"])
        await table((config as Record<string, unknown>)[key], `target.${target}.${key}`);
    }
    for (const [registry, entries] of Object.entries(manifest.patch ?? {})) await table(entries, `patch.${registry}`);
    await table(manifest.replace, "replace");
    for (const member of manifest.workspace?.members ?? []) {
      if (typeof member !== "string" || /[*?[\]{}]/.test(member)) continue;
      const cargo = path.posix.join(dir, member, "Cargo.toml");
      const problem = await sourcePathStatus(root, cargo, "file");
      if (problem) report(relative, "workspace.members", cargo, problem);
    }
  }
  return blockers;
}

export function selectCargoPackage(inventory: CargoInventory, requested?: string) {
  const eligible = inventory.packages.filter(p => p.library && !p.procMacro);
  const selected = requested ? inventory.packages.find(p => p.name === requested)
    : inventory.packages.find(p => p.manifest === "Cargo.toml" && p.library && !p.procMacro) ?? (eligible.length === 1 ? eligible[0] : undefined);
  if (!selected) throw new Error(`Choose a library package with --package NAME. Run bugsbuddy inspect . to list targets (${eligible.length} eligible library packages).`);
  if (!selected.library || selected.procMacro) throw new Error(`${selected.name} is ${selected.procMacro ? "a proc-macro" : "not a library"} target; automatic library checking is unavailable. No verification ran.`);
  return selected;
}

/** Never execute Cargo credential plugins or compiler wrappers in networked preparation. */
export async function validatePreparationConfig(root: string) {
  const configurations: { name: string; text: string }[] = [];
  for (const file of [".cargo/config", ".cargo/config.toml"]) {
    if (!await exists(root, file)) continue;
    const config = await readToml(root, file);
    const walk = (value: unknown) => {
      if (!value || typeof value !== "object") return;
      for (const [key, child] of Object.entries(value)) {
        if (/^(credential-provider|global-credential-providers|credential-alias|include|rustc|rustc-wrapper|rustc-workspace-wrapper|runner|token|password|secret)$/i.test(key) ||
            /^(RUSTC|RUSTC_WRAPPER|RUSTC_WORKSPACE_WRAPPER|CARGO_CREDENTIAL_.*)$/i.test(key))
          throw new Error(`Networked dependency preparation does not support executable, included or credential-bearing Cargo configuration (${file}: ${key}). No credentials were requested or forwarded.`);
        walk(child);
      }
    };
    // Cargo's [env] is needed by legitimate builds, but must not inject Git,
    // proxy or executable settings into the networked resolver. Preserve it in
    // the offline build configuration; omit it only from the preparation copy.
    const preparationConfig = { ...config };
    delete preparationConfig.env;
    walk(preparationConfig);
    configurations.push({ name: path.basename(file), text: stringify(preparationConfig) });
  }
  return configurations;
}

export async function mergeCargoVendorConfig(root: string, text: string) {
  if (!text.trim()) return; // Cargo emits no source replacement when there are no dependencies.
  const emitted = parse(text);
  if (!emitted.source || typeof emitted.source !== "object") throw new Error("Cargo vendor did not emit a source replacement configuration.");
  for (const entry of Object.values(emitted.source)) {
    if (entry && typeof entry === "object" && "directory" in entry) entry.directory = "vendor";
  }
  await fs.mkdir(path.join(root, ".cargo"), { recursive: true });
  const legacy = path.join(root, ".cargo/config");
  const file = await fs.stat(legacy).then(() => legacy, () => path.join(root, ".cargo/config.toml"));
  const existing: Record<string, any> = parse(await fs.readFile(file, "utf8").catch(() => ""));
  const sources = existing.source && typeof existing.source === "object" ? existing.source : {};
  existing.source = { ...sources, ...emitted.source };
  await fs.writeFile(file, stringify(existing), { mode: 0o600 });
}
