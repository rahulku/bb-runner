// Explicit real-Docker compatibility checks. Never builds, pulls or uploads.
import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { runKani } from "../dist/kani-runner.js";
import { runCbmc } from "../dist/cbmc-runner.js";
import { inspectWorker } from "../dist/platform.js";

test("local Docker adapters retain scoped/manual Rust and C/C++ compatibility", { timeout: 240000 }, async t => {
  const runRoot = path.join(os.tmpdir(), "sabkaproof-runs");
  await fs.mkdir(runRoot, { recursive: true });
  const root = await fs.mkdtemp(path.join(runRoot, "local-docker-"));
  await fs.chmod(root, 0o755);
  try {
    const rust = path.join(root, "rust");
    await fs.mkdir(path.join(rust, "src"), { recursive: true });
    await fs.writeFile(path.join(rust, "Cargo.toml"),
      '[package]\nname="local-docker"\nversion="0.0.0"\nedition="2021"\npublish=false\n');
    await fs.writeFile(path.join(rust, "src/lib.rs"), `
pub fn selected(value: u8) -> u16 { value as u16 + 1 }
pub fn excluded(value: u8) -> u8 { 1 / value }
#[kani::proof]
#[kani::unwind(4)]
fn manual() { let value: u8 = kani::any(); assert!(selected(value) <= 256); }
`);
    const kaniImage = await inspectWorker("kani");
    assert(kaniImage.available, kaniImage.error);
    await t.test("manual Rust harness retains its verdict and installed image ID", async () => {
      const result = await runKani(rust, undefined, { harness: "manual" });
      assert.equal(result.outcome, "success", result.stderr);
      assert(result.proofCoverage.workerImage.includes(kaniImage.imageId));
      assert(result.proofCoverage.targets.some(target => target.kind === "harness" && target.status === "verified"));
    });
    const scopeOptions = { config: {
        scope: { kind: "function", package: "local-docker", target: "local_docker::selected" },
        budget: { timeoutSeconds: 300, harnessTimeoutSeconds: 300, unwind: 10 },
    } };
    await t.test("mixed manual proofs still refuse unsupported automatic function isolation", async () => {
      const result = await runKani(rust, undefined, scopeOptions);
      assert.equal(result.outcome, "compile_error");
      assert.match(result.stderr, /cannot isolate automatic module\/function checks/);
    });
    await t.test("function scope checks the selected function, not the excluded defect", async () => {
      const scoped = path.join(root, "scoped");
      await fs.mkdir(path.join(scoped, "src"), { recursive: true });
      await fs.copyFile(path.join(rust, "Cargo.toml"), path.join(scoped, "Cargo.toml"));
      await fs.writeFile(path.join(scoped, "src/lib.rs"),
        "pub fn selected(value: u8) -> u16 { value as u16 + 1 }\npub fn excluded(value: u8) -> u8 { 1 / value }\n");
      const result = await runKani(scoped, undefined, scopeOptions);
      assert.equal(result.outcome, "success", result.stderr);
      assert(result.proofCoverage.workerImage.includes(kaniImage.imageId));
      assert(result.proofCoverage.targets.some(target => target.name.endsWith("::selected") && target.status === "verified"));
      assert(!result.proofCoverage.targets.some(target => target.name.endsWith("::excluded") && ["verified", "failed"].includes(target.status)));
    });
    const cbmcImage = await inspectWorker("cbmc");
    assert(cbmcImage.available, cbmcImage.error);
    for (const language of ["c", "cpp"]) await t.test(`${language} native checks retain their verdict and installed image ID`, async () => {
      const directory = path.join(root, language);
      await fs.mkdir(directory);
      await fs.writeFile(path.join(directory, `proof.${language}`),
        'unsigned widen(unsigned char x) { __CPROVER_assert((unsigned)x + 1 <= 256, "bounded addition"); return (unsigned)x + 1; }\n');
      const result = await runCbmc(directory);
      assert.equal(result.outcome, "success", result.stderr);
      assert(result.proofCoverage.workerImage.includes(cbmcImage.imageId));
      assert(result.proofCoverage.targets.some(target => target.status === "verified"));
    });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
