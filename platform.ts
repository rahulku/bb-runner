import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { capture } from "./runtime";
import { isBareImageId, isPinnedRegistryImage, workerImages } from "./worker-config";

export const PLATFORM = "linux/amd64";
export const assets = path.dirname(typeof import.meta.url === "string" ? fileURLToPath(import.meta.url) : __filename);
export const IMAGES = workerImages();
export type Tool = keyof typeof IMAGES;
type Runner = typeof capture;
// Share the execution boundary with the readiness probe. No host code fallback.
export const CONTAINER_FLAGS = [
  "--platform", PLATFORM, "--pull=never", "--network=none", "--read-only",
  "--security-opt=no-new-privileges", "--cap-drop=ALL", "--cpus=2",
  "--memory=4g", "--memory-swap=4g", "--pids-limit=256", "--ulimit", "nofile=1024:1024",
  "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=128m",
  "--tmpfs", "/workspace:rw,exec,nosuid,nodev,size=2g,mode=1777",
  "--user", "1000:1000",
];
export const MAC_HINT = "On Apple Silicon, start Docker Desktop, select Apple Virtualization framework and enable Rosetta for x86_64/amd64 emulation if offered; apply and restart. Docker VMM currently lacks Rosetta and may be much slower. Allocate at least 2 CPUs and more than 4 GiB RAM to Docker. Check Resources > File sharing if mounts are denied.";

export async function dockerState(run: Runner = capture) {
  const result = await run(["version", "--format", "{{json .Server}}"], 10000);
  let server: { Os?: string; Arch?: string; Version?: string } = {};
  let error: string | null = null;
  if (result.code !== 0 || result.timedOut) {
    error = /ENOENT|not found/i.test(result.stderr)
      ? "Docker CLI not found. Install Docker Desktop, open it, and reopen your terminal."
      : "Cannot reach Docker. Start Docker Desktop/Engine and check your Docker context and user permissions.";
  } else {
    try {
      const parsed = JSON.parse(result.stdout);
      if (!parsed || typeof parsed !== "object" || typeof parsed.Os !== "string" || typeof parsed.Arch !== "string") throw new Error("Invalid Docker server response.");
      server = parsed;
    } catch { error = "Docker returned unreadable server information. Update Docker Desktop/Engine."; }
  }
  const architecture = server.Arch ?? null;
  const mode = architecture === "amd64" || architecture === "x86_64" ? "native"
    : architecture === "arm64" || architecture === "aarch64" ? "emulated" : "unsupported";
  const available = error === null;
  if (available && (server.Os !== "linux" || mode === "unsupported")) {
    error = "Workers require a Linux amd64 or arm64 Docker engine. Switch Docker Desktop to Linux containers.";
  }
  return { available, os: server.Os ?? null, architecture, version: server.Version ?? null,
    workerPlatform: PLATFORM, mode, compatible: available && error === null, error };
}

export async function requireDocker(run: Runner = capture) {
  const docker = await dockerState(run);
  if (!docker.compatible) throw new Error(`${docker.error} ${MAC_HINT} Discovery still works without Docker.`);
  return docker;
}

export async function inspectWorker(tool: Tool, run: Runner = capture) {
  const result = await run(["image", "inspect", "--format",
    '{"id":{{json .Id}},"os":{{json .Os}},"architecture":{{json .Architecture}},"sourceSha256":{{json (index .Config.Labels "bugsbuddy.worker-source-sha256")}}}', IMAGES[tool]], 15000);
  let image: { id?: string; os?: string; architecture?: string; sourceSha256?: string } = {};
  try { if (result.code === 0 && !result.timedOut) image = JSON.parse(result.stdout); } catch { /* fail explicitly below */ }
  const exists = Boolean(image.id && /^sha256:[a-f0-9]{64}$/.test(image.id));
  const available = exists && image.os === "linux" && image.architecture === "amd64";
  const action = isPinnedRegistryImage(IMAGES[tool]) ? "pull" : "build";
  return { tool, tag: IMAGES[tool], available, imageId: exists ? image.id! : null,
    sourceSha256: image.sourceSha256 ?? null,
    platform: exists ? `${image.os}/${image.architecture}` : null,
    error: available ? null : `${exists ? "Worker has the wrong platform" : "Worker image is unavailable"}. Run bugsbuddy setup --tool ${tool} to ${action} ${PLATFORM}.` };
}

export async function probeWorker(tool: Tool, imageId: string, run: Runner = capture) {
  const name = `bugsbuddy-probe-${randomUUID()}`;
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "bugsbuddy-probe-")));
  try {
    await fs.chmod(directory, 0o755);
    await fs.writeFile(path.join(directory, "marker"), "bugsbuddy-platform-probe", { mode: 0o644 });
    const result = await run(["run", "--rm", "--init", "--name", name, ...CONTAINER_FLAGS,
      "--workdir", "/workspace", "--env", "RUSTUP_TOOLCHAIN=nightly-2026-08-21",
      "--mount", `type=bind,src=${directory},dst=/probe,readonly`, "--entrypoint", "/bin/sh", imageId,
      "-eu", "-c", `test "$(uname -m)" = x86_64; test "$(cat /probe/marker)" = bugsbuddy-platform-probe; ${tool === "kani" ? "cargo kani --version" : "cbmc --version"}`], 60000, name);
    const ready = result.code === 0 && !result.timedOut && !result.interrupted && !result.outputLimit &&
      result.stdout.includes(tool === "kani" ? "0.68.0" : "6.10.0");
    return { ready, versionOutput: ready ? result.stdout.trim().slice(0, 300) : null,
      error: ready ? null : `The ${PLATFORM} worker could not execute its version and read-only bind-mount probe. ${MAC_HINT} ${result.timedOut ? "Probe timed out." : (result.stderr || result.stdout).slice(-700)}` };
  } finally {
    await run(["rm", "-f", name], 10000);
    await fs.rm(directory, { recursive: true, force: true });
  }
}

export async function requireWorker(tool: Tool, run: Runner = capture) {
  await requireDocker(run);
  const image = await inspectWorker(tool, run);
  if (!image.available) throw new Error(image.error!);
  const probe = await probeWorker(tool, image.imageId!, run);
  if (!probe.ready) throw new Error(probe.error!);
  return image.imageId!;
}

export async function workerSourceHash(tool: Tool) {
  const hash = createHash("sha256");
  for (const filename of ["Dockerfile", "entrypoint.sh"]) {
    hash.update(filename).update("\0").update(await fs.readFile(path.join(assets, `${tool}-worker`, filename)));
  }
  return hash.digest("hex");
}

export async function setupWorker(tool: Tool, log: (message: string) => void = () => undefined, run: Runner = capture) {
  // A setup command must never overwrite a caller's bare local image ID.
  if (isBareImageId(IMAGES[tool])) {
    throw new Error(`Cannot setup a bare ${tool} image ID. Use a pinned registry reference or a local tag for setup.`);
  }
  await requireDocker(run);
  if (isPinnedRegistryImage(IMAGES[tool])) {
    log(`Pulling pinned ${tool} runner for ${PLATFORM}. No repository is being executed or uploaded.`);
    const pull = await run(["pull", "--platform", PLATFORM, IMAGES[tool]], 1800000);
    if (pull.stdout) log(pull.stdout);
    if (pull.stderr) log(pull.stderr);
    if (pull.code !== 0 || pull.timedOut || pull.interrupted || pull.outputLimit) {
      throw new Error((pull.timedOut ? "Worker pull exceeded 30 minutes." : (pull.stderr || pull.stdout).slice(-2000)) + "\n" + MAC_HINT);
    }
    return requireWorker(tool, run);
  }
  if (IMAGES[tool].includes("@")) {
    throw new Error(`Invalid immutable ${tool} image reference. Expected a sha256 digest pin.`);
  }
  log(`Building ${tool} for ${PLATFORM}. Initial downloads may take many minutes (30-minute deadline). No repository is being executed or uploaded.`);
  const sourceSha256 = await workerSourceHash(tool);
  const build = await run(["build", "--platform", PLATFORM,
    "--label", `bugsbuddy.worker-source-sha256=${sourceSha256}`,
    "-t", IMAGES[tool], path.join(assets, `${tool}-worker`)], 1800000);
  if (build.stdout) log(build.stdout);
  if (build.stderr) log(build.stderr);
  if (build.code !== 0 || build.timedOut || build.interrupted || build.outputLimit) {
    throw new Error((build.timedOut ? "Worker build exceeded 30 minutes." : (build.stderr || build.stdout).slice(-2000)) + "\n" + MAC_HINT);
  }
  return requireWorker(tool, run);
}

export async function doctor(tool?: Tool, run: Runner = capture) {
  const docker = await dockerState(run);
  const images = [];
  for (const name of (tool ? [tool] : ["kani", "cbmc"]) as Tool[]) {
    const image = await inspectWorker(name, run);
    const probe = docker.compatible && image.available ? await probeWorker(name, image.imageId!, run) : null;
    images.push({ ...image, runtimeReady: probe?.ready ?? false, versionOutput: probe?.versionOutput ?? null,
      error: image.error ?? probe?.error ?? docker.error });
  }
  return { dockerAvailable: docker.available, docker, host: { os: process.platform, architecture: process.arch },
    discoveryReady: true, verificationReady: docker.compatible && images.every(i => i.runtimeReady),
    images, networkDuringChecks: false, uploads: false,
    note: "Probe checks the pinned binary, architecture and a disposable bind mount, not your repository build. Owned Rust/C/C++ fixtures passed on Apple Silicon with amd64 emulation on 2026-12-06 for the recorded pre-hardening images only. Changed worker images require fresh acceptance; this is not acceptance of every Mac, image or repository.",
    ...(docker.mode === "emulated" ? { hint: MAC_HINT } : {}) };
}
