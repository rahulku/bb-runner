// Runs only from the self-contained private bundle produced by build-mac-acceptance.mjs.
import { promises as fs } from "node:fs";
import { writeSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const results = path.join(root, "results");
const summary = { schema: "bugsbuddy.apple-silicon-acceptance/1", startedAt: new Date().toISOString(),
  status: "incomplete", host: { os: process.platform, architecture: process.arch, node: process.version }, steps: [] };
let env = { ...process.env };

async function run(name, executable, args, { expected = 0, timeout = 1800000, extraEnv = {} } = {}) {
  console.log(`\n--- ${name} ---`);
  const logfile = await fs.open(path.join(results, `${name}.log`), "w");
  let stdout = "", stderr = "";
  const result = await new Promise(resolve => {
    const child = spawn(executable, args, { cwd: root, env: { ...env, ...extraEnv }, stdio: ["ignore", "pipe", "pipe"] });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGTERM"); }, timeout);
    child.stdout.on("data", bytes => { stdout += bytes; process.stdout.write(bytes); writeSync(logfile.fd, bytes); });
    child.stderr.on("data", bytes => { stderr += bytes; process.stderr.write(bytes); writeSync(logfile.fd, bytes); });
    child.on("error", error => { clearTimeout(timer); resolve({ code: null, error: error.message }); });
    child.on("close", (code, signal) => { clearTimeout(timer); resolve({ code, signal, timedOut }); });
  });
  await logfile.close();
  summary.steps.push({ name, ...result, expected });
  assert.equal(result.code, expected, `${name} failed. Keep the results folder and share the failure.`);
  assert(!result.timedOut && !result.signal, `${name} did not finish normally.`);
  return { stdout, stderr };
}

// Refuse stale receipts rather than deleting or mixing a previous run.
await fs.mkdir(results);
try {
  assert.equal(process.platform, "darwin", "Run this bundle on your Mac, not Linux.");
  assert.equal(process.arch, "arm64", "Run native arm64 Node.js on Apple Silicon (not a Rosetta terminal).");
  assert(Number(process.versions.node.split(".")[0]) >= 22, "Node.js 22 or later is required.");
  const manifest = JSON.parse(await fs.readFile(path.join(root, "bundle-manifest.json"), "utf8"));
  for (const [filename, expected] of Object.entries(manifest.files)) {
    assert.equal(createHash("sha256").update(await fs.readFile(path.join(root, filename))).digest("hex"), expected,
      `Bundle file changed: ${filename}`);
  }
  summary.bundle = manifest;
  summary.host.macOS = (await run("macos-version", "/usr/bin/sw_vers", ["-productVersion"], { timeout: 10000 })).stdout.trim();
  summary.host.model = (await run("mac-model", "/usr/sbin/sysctl", ["-n", "hw.model"], { timeout: 10000 })).stdout.trim();
  const docker = (await run("docker-location", "/usr/bin/which", ["docker"], { timeout: 10000 })).stdout.trim();
  assert(path.isAbsolute(docker), "Docker CLI must be installed.");
  const server = JSON.parse((await run("docker-version", docker, ["version", "--format", "{{json .Server}}"], { timeout: 15000 })).stdout);
  assert.equal(server.Os, "linux");
  assert(["arm64", "aarch64"].includes(server.Arch), "Use the local Apple Silicon Docker engine, not an amd64 remote engine.");
  summary.docker = { os: server.Os, architecture: server.Arch, version: server.Version };
  const resources = JSON.parse((await run("docker-resources", docker, ["info", "--format",
    '{"cpus":{{.NCPU}},"memoryBytes":{{.MemTotal}}}'], { timeout: 15000 })).stdout);
  assert(resources.cpus >= 2 && resources.memoryBytes > 4 * 1024 ** 3, "Docker needs 2 CPUs and more than 4 GiB RAM.");
  summary.docker.resources = resources;

  const bin = path.join(results, "bin");
  await fs.mkdir(bin);
  // The fixed shim captures all Docker calls from the real packaged CLI and adapters.
  const shellQuote = text => `'${text.replaceAll("'", "'\\''")}'`;
  await fs.writeFile(path.join(bin, "docker"),
    `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(path.join(root, "mac-docker-audit.mjs"))} "$@"\n`, { mode: 0o755 });
  const suffix = manifest.sourceFingerprint.slice(0, 12);
  env = { ...env, PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    BUGSBUDDY_REAL_DOCKER: docker, BUGSBUDDY_DOCKER_AUDIT: path.join(results, "docker-audit.jsonl"),
    BUGSBUDDY_ACCEPTANCE_PHASE: "build",
    KANI_WORKER_IMAGE: `bugsbuddy/kani-worker:mac-acceptance-${suffix}`,
    CBMC_WORKER_IMAGE: `bugsbuddy/cbmc-worker:mac-acceptance-${suffix}`,
    BUGSBUDDY_HOME: path.join(results, "cli-home") };
  await run("unpack-packaged-cli", "/usr/bin/tar", ["-xzf", manifest.cliArchive, "-C", "cli"], { timeout: 10000 });
  const cli = path.join(root, "cli/package/bugsbuddy.mjs");
  for (const tool of ["kani", "cbmc"]) {
    const context = path.join(root, "cli/package", `${tool}-worker`);
    const hash = createHash("sha256");
    for (const filename of ["Dockerfile", "entrypoint.sh"])
      hash.update(filename).update("\0").update(await fs.readFile(path.join(context, filename)));
    await run(`build-${tool}`, path.join(bin, "docker"), ["build", "--platform", "linux/amd64",
      "--label", `bugsbuddy.worker-source-sha256=${hash.digest("hex")}`,
      "-t", env[tool === "kani" ? "KANI_WORKER_IMAGE" : "CBMC_WORKER_IMAGE"], context]);
  }
  env.BUGSBUDDY_ACCEPTANCE_PHASE = "verify";
  const readiness = JSON.parse((await run("packaged-cli-doctor", process.execPath, [cli, "doctor", "--json"], { timeout: 180000 })).stdout);
  assert.equal(readiness.verificationReady, true);
  assert.equal(readiness.docker.mode, "emulated");
  summary.images = readiness.images;
  const missing = JSON.parse((await run("missing-image-doctor", process.execPath,
    [cli, "doctor", "--tool", "kani", "--json"],
    { expected: 2, timeout: 30000, extraEnv: { KANI_WORKER_IMAGE: `bugsbuddy/kani-worker:missing-${Date.now()}` } })).stdout);
  assert.equal(missing.verificationReady, false);
  assert.equal(missing.images[0].available, false);
  await run("offline-deadline-and-policy", process.execPath, ["--test", "--test-reporter=tap",
    "runner/tests/library.test.mjs", "runner/tests/local-images.test.mjs"]);
  await run("scoped-manual-rust-c-cpp", process.execPath,
    ["--test", "--test-reporter=tap", "runner/tests/local-compatibility.mjs"]);
  const kani = readiness.images.find(image => image.tool === "kani");
  await run("native-container-acceptance", process.execPath,
    ["runner/scripts/test-container.mjs", kani.imageId], { timeout: 1900000 });
  const audit = (await fs.readFile(env.BUGSBUDDY_DOCKER_AUDIT, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert(!audit.some(command => command.rejection || command.args[0] === "pull"));
  assert.equal(audit.filter(command => command.args[0] === "build").length, 2);
  assert(audit.filter(command => command.args[0] === "build").every(command => command.phase === "build"));
  const launches = audit.filter(command => command.args[0] === "run");
  assert(launches.length > 0);
  assert(launches.every(command => command.args.includes("--pull=never") && command.args.includes("--network=none")));
  summary.isolation = { explicitBuilds: 2, runCommands: launches.length, implicitPulls: false, networkDuringChecks: false };
  summary.status = "passed";
} catch (error) {
  summary.status = "failed";
  summary.error = error.message;
  console.error(`\nCHECKS DID NOT PASS: ${error.message}`);
  process.exitCode = 2;
} finally {
  summary.finishedAt = new Date().toISOString();
  // Preserve original native evidence even when an assertion or test step failed.
  const nativeReceipt = path.join(root, "runner/generated-artifacts/container-evidence.json");
  if (await fs.stat(nativeReceipt).then(() => true, () => false))
    await fs.copyFile(nativeReceipt, path.join(results, "container-evidence.json"));
  await fs.writeFile(path.join(results, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  // Only this run's dedicated evidence folder is archived; no source, credentials or personal files.
  const archive = spawn("/usr/bin/tar", ["-czf", path.join(root, "mac-results.tgz"), "-C", root, "results"], { stdio: "inherit" });
  const archived = await new Promise(resolve => {
    archive.on("error", () => resolve(false));
    archive.on("exit", code => resolve(code === 0));
  });
  console.log(`\nOutcome: ${summary.status}. ${archived ? "Share mac-results.tgz" : "Share results/summary.json and the failed step log"}.`);
  console.log("No reports were uploaded. Local worker images were retained; no unrelated containers or images were removed.");
}
