import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { workerImages, LOCAL_WORKER_IMAGES, PUBLISHED_WORKER_IMAGES } from "../dist/worker-config.js";
import { IMAGES, setupWorker, doctor } from "../dist/platform.js";

const id = `sha256:${"a".repeat(64)}`;
const receipt = { code: 0, stdout: "", stderr: "", timedOut: false, interrupted: false, outputLimit: false };

test("one image configuration covers published digest-pinned defaults, per-tool overrides and legacy Rust override", () => {
  assert.deepEqual(PUBLISHED_WORKER_IMAGES, {
    kani: "docker.io/rahulskumar/bb-kani-worker:0.1.0@sha256:128aad77148eec2b1e26d34c6fafa3eb84a6c380711abac9935cdf441b9cda01",
    cbmc: "docker.io/rahulskumar/bb-cbmc-worker:0.1.0@sha256:217db104dee1a4a208be4de1f30e7ab03e9b53d69b395be1bd92bc2cecc4dd3a",
  });
  assert.deepEqual(LOCAL_WORKER_IMAGES, PUBLISHED_WORKER_IMAGES);
  assert.deepEqual(workerImages({}), PUBLISHED_WORKER_IMAGES);
  assert.deepEqual(workerImages({ KANI_WORKER_IMAGE: id, CBMC_WORKER_IMAGE: "owned/cbmc:local",
    SABKAPROOF_RUNNER_IMAGE: "legacy" }), { kani: id, cbmc: "owned/cbmc:local" });
  assert.equal(workerImages({ SABKAPROOF_RUNNER_IMAGE: "legacy" }).kani, "legacy");
});

for (const tool of ["kani", "cbmc"]) {
  test(`${tool} explicit setup pulls the pinned registry image and probes without pulling during execution`, async () => {
    const commands = [];
    const run = async args => {
      commands.push(args);
      if (args[0] === "version") return { ...receipt, stdout: '{"Os":"linux","Arch":"amd64","Version":"owned"}' };
      if (args[0] === "image") {
        assert.equal(args.at(-1), IMAGES[tool]);
        return { ...receipt, stdout: JSON.stringify({ id, os: "linux", architecture: "amd64" }) };
      }
      if (args[0] === "run") {
        assert(args.includes(id));
        assert(args.includes("--pull=never"));
        return { ...receipt, stdout: tool === "kani" ? "cargo-kani 0.68.0" : "6.10.0" };
      }
      return receipt;
    };
    assert.equal(await setupWorker(tool, () => {}, run), id);
    const pull = commands.find(args => args[0] === "pull");
    assert.deepEqual(pull, ["pull", "--platform", "linux/amd64", IMAGES[tool]]);
    assert.equal(commands.filter(args => args[0] === "build").length, 0);
    commands.length = 0;
    assert.equal((await doctor(tool, run)).verificationReady, true);
    assert(!commands.some(args => ["build", "pull"].includes(args[0])));
  });
}

test("missing images stay unavailable; doctor never builds, pulls or runs a replacement", async () => {
  const commands = [];
  const result = await doctor("kani", async args => {
    commands.push(args);
    return args[0] === "version"
      ? { ...receipt, stdout: '{"Os":"linux","Arch":"amd64"}' }
      : { ...receipt, code: 1, stderr: "No such image" };
  });
  assert.equal(result.verificationReady, false);
  assert.match(result.images[0].error, /setup/);
  assert.match(result.note, /not your repository build/);
  assert.match(result.note, /Owned Rust\/C\/C\+\+ fixtures passed on Apple Silicon/);
  assert.doesNotMatch(result.note, /validation is still pending/);
  assert.deepEqual(commands.map(args => args[0]), ["version", "image"]);
});

test("legacy Rust and C/C++ adapters use the shared selection and explicitly forbid implicit pulls", async () => {
  for (const name of ["kani-runner", "cbmc-runner"]) {
    const source = await readFile(new URL(`../${name}.ts`, import.meta.url), "utf8");
    assert.match(source, /const WORKER_IMAGE = IMAGES\./);
    // Each legacy launch (including Rust preparation) has the same no-pull rule.
    for (const launch of source.matchAll(/(?:const args|const workerArgs) = \[([\s\S]*?)\n  \];/g)) {
      if (launch[1].includes('"run"')) assert.match(launch[1], /"--pull=never"/);
    }
  }
});
