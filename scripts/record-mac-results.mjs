// Validate owner-returned receipts without extracting or executing archive content.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";

const root = fileURLToPath(new URL("../", import.meta.url));
const archive = process.argv[2];
if (!archive) throw new Error("Usage: node scripts/record-mac-results.mjs <owner-results.tgz> [supplied-bundle.zip]");
const bundleArchive = process.argv[3]
  ? path.resolve(process.argv[3])
  : path.join(root, "release/mac-acceptance/bugsbuddy-mac-checks.zip");
const read = name => execFileSync("tar", ["-xOzf", archive, `results/${name}`],
  { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
const summary = JSON.parse(read("summary.json"));
const native = JSON.parse(read("container-evidence.json"));
const audit = read("docker-audit.jsonl").trim().split("\n").map(line => JSON.parse(line));
const supplied = JSON.parse(execFileSync("unzip", ["-p",
  bundleArchive,
  "bugsbuddy-mac-checks/bundle-manifest.json"], { encoding: "utf8" }));
assert.deepEqual(summary.bundle, supplied, "receipts must match the supplied bundle, not a different snapshot");
assert.equal(summary.status, "passed");
assert.equal(summary.host.os, "darwin");
assert.equal(summary.host.architecture, "arm64");
assert.equal(summary.docker.os, "linux");
assert.equal(summary.docker.architecture, "arm64");
assert(summary.steps.every(step => step.code === step.expected && !step.signal && !step.timedOut));

const doctor = JSON.parse(read("packaged-cli-doctor.log"));
assert.equal(doctor.verificationReady, true);
assert.equal(doctor.docker.mode, "emulated");
assert.equal(doctor.uploads, false);
assert.deepEqual(doctor.images, summary.images);
for (const tool of ["kani", "cbmc"]) {
  const image = summary.images.find(image => image.tool === tool);
  assert(image.runtimeReady && image.available);
  assert.equal(image.platform, "linux/amd64");
  assert.match(image.imageId, /^sha256:[a-f0-9]{64}$/);
  const hash = createHash("sha256");
  for (const filename of ["Dockerfile", "entrypoint.sh"])
    hash.update(filename).update("\0").update(await fs.readFile(path.join(root, `${tool}-worker`, filename)));
  assert.equal(image.sourceSha256, hash.digest("hex"), "tested worker source must match current worker source");
  assert(read(`build-${tool}.log`).includes(image.imageId), "build export must match the installed image identity");
}
const missing = JSON.parse(read("missing-image-doctor.log"));
assert.equal(missing.verificationReady, false);
assert.equal(missing.images[0].available, false);
const builds = audit.filter(command => command.args[0] === "build");
assert.equal(builds.length, 2);
assert(builds.every(command => command.phase === "build" &&
  command.args[command.args.indexOf("--platform") + 1] === "linux/amd64"));
assert(!audit.some(command => command.rejection || command.args[0] === "pull"));
const launches = audit.filter(command => command.args[0] === "run");
assert.equal(launches.length, 16);
assert(launches.every(command => command.args.includes("--pull=never") && command.args.includes("--network=none")));
for (const [file, tests] of [["offline-deadline-and-policy.log", 16],
  ["scoped-manual-rust-c-cpp.log", 6], ["native-container-acceptance.log", 10]]) {
  const tap = read(file);
  assert(tap.includes(`# tests ${tests}\n`) && tap.includes(`# pass ${tests}\n`) && tap.includes("# fail 0\n"));
  assert(!/^\s*not ok\b/m.test(tap));
}
assert.equal(native.imageId, summary.images.find(image => image.tool === "kani").imageId);
assert.deepEqual(native.sourceBefore, native.sourceAfter);
assert.equal(Object.keys(native.sourceBefore).length, 6);
for (const [filename, hash] of Object.entries(native.sourceBefore)) {
  assert(/^(safe|bug|compile-error)\/(Cargo\.toml|src\/lib\.rs)$/.test(filename), "only owned fixture paths are allowed");
  assert.equal(createHash("sha256").update(await fs.readFile(path.join(root, "tests/fixtures", filename))).digest("hex"), hash);
}
const good = native.operations.find(operation => operation.operation === "verify" && operation.source === "safe").result;
assert.equal(good.evidenceIncomplete, false);
assert.equal(good.termination, "completed");
assert(good.checks.some(check => check.status === "verified"));
const bad = native.operations.find(operation => operation.operation === "verify" && operation.source === "bug").result;
assert.equal(bad.evidenceIncomplete, false);
assert.equal(bad.termination, "error");
assert(bad.checks.some(check => check.status === "failed" && check.counterexample.steps.length > 0));
const compiler = native.operations.find(operation => operation.source === "compile-error").result;
assert.equal(compiler.termination, "error");
assert.equal(compiler.checks, null);
assert.equal(native.timeoutResult.timedOut, true);
assert(native.inheritedDeadline.launchTimeoutMs > 0 && native.inheritedDeadline.launchTimeoutMs <= 60000);
assert.equal(native.inheritedDeadline.expiredParentLaunchedNothing, true);
assert(native.commands.some(command => command.args[0] === "run" &&
  command.timeoutMs === native.inheritedDeadline.launchTimeoutMs));
for (const command of native.commands.filter(command => command.args[0] === "run")) {
  const name = command.args[command.args.indexOf("--name") + 1];
  assert(native.commands.some(inspection => inspection.args[0] === "inspect" && inspection.args[1] === name &&
    inspection.result.code !== 0 && /No such (?:object|container)/i.test(inspection.result.stderr)),
  `missing positive evidence of cleanup: ${name}`);
}

// Keep each new bundle's acceptance separate from historical evidence.
const destination = process.argv[3]
  ? path.join(root, "release/mac-acceptance", `evidence-${supplied.sourceFingerprint.slice(0, 12)}`)
  : path.join(root, "release/mac-acceptance/evidence-2026-12-06");
if (process.argv[3]) await fs.mkdir(destination);
else await fs.mkdir(destination, { recursive: true });
const files = ["summary.json", "container-evidence.json", "docker-audit.jsonl",
  "packaged-cli-doctor.log", "missing-image-doctor.log", "scoped-manual-rust-c-cpp.log",
  "native-container-acceptance.log", "offline-deadline-and-policy.log", "build-kani.log", "build-cbmc.log"];
for (const file of files)
  await fs.writeFile(path.join(destination, file), read(file).replaceAll(/\/Users\/[^/\s"\\]+/g, "/Users/<redacted>"));
const receipt = {
  schema: "bugsbuddy.apple-silicon-evidence-review/1",
  origin: "Owner executed the private handoff on their authorized local Mac; returned receipts were checked in the workspace.",
  originalArchiveSha256: createHash("sha256").update(await fs.readFile(archive)).digest("hex"),
  bundleSourceFingerprint: supplied.sourceFingerprint,
  host: summary.host, docker: summary.docker, images: summary.images,
  checks: { offline: 16, compatibility: 6, nativeContainer: 10, explicitBuilds: builds.length,
    launches: launches.length, inheritedLaunchTimeoutMs: native.inheritedDeadline.launchTimeoutMs },
  redactions: "Only /Users/<account> prefixes were replaced with /Users/<redacted>; native verdicts and traces were not changed.",
  limitation: "Observed owner-run fixture acceptance on this host and these images; not a signed attestation or universal Mac/release certification.",
};
await fs.writeFile(path.join(destination, "review.json"), JSON.stringify(receipt, null, 2) + "\n");
console.log(JSON.stringify(receipt, null, 2));
