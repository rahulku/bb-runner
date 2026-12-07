import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createRunner, RUNNER_PROTOCOL, RunnerRequestSchema, withAnalysisDeadline } from "../dist/index.js";
import { withAnalysisBudget } from "../dist/budget.js";
import { PREPARE_SCRIPT } from "../dist/prepare-rust.js";
const root = fileURLToPath(new URL("../", import.meta.url));
const imageId = `sha256:${"a".repeat(64)}`;
const request = { protocol: RUNNER_PROTOCOL, id: "owned", source: "owned", operation: "probe",
  tool: "kani", remainingMs: 300000, expectedImageId: imageId, allowNetwork: false };
const receipt = { code: 0, stdout: "cargo-kani 0.68.0", stderr: "",
  timedOut: false, interrupted: false, outputLimit: false };
async function temporary(fn) {
  const source = await fs.mkdtemp(path.join(os.tmpdir(), "bugsbuddy-runner-test-"));
  try { return await fn(source); } finally { await fs.rm(source, { recursive: true, force: true }); }
}

test("public requests reject commands, host paths, mutable images and unconsented network use", () => {
  assert(RunnerRequestSchema.safeParse(request).success);
  for (const changes of [
    { source: "../../host" }, { expectedImageId: "latest" }, { remainingMs: 300001 },
    { script: "owned-invalid" }, { dockerArgs: ["--privileged"] }, { allowNetwork: true },
    { operation: "prepare", tool: "cbmc" },
  ]) assert.equal(RunnerRequestSchema.safeParse({ ...request, ...changes }).success, false);
});

test("built public and budget entries inherit one partly consumed clock", () => temporary(async source => {
  let now = 1000;
  const calls = [];
  const client = createRunner({ resolveSource: async () => source,
    run: async (args, timeout) => { calls.push({ args, timeout }); return receipt; } });
  await withAnalysisBudget(async () => {
    now += 251000;
    const response = await client.execute(request);
    assert.equal(calls[0].timeout, 49000);
    assert.equal(response.imageId, imageId);
    const args = calls[0].args;
    for (const flag of ["--network=none", "--read-only", "--pull=never", "--cap-drop=ALL",
      "--security-opt=no-new-privileges", "--cpus=2", "--memory=4g", "--pids-limit=256"])
      assert(args.includes(flag), `missing isolation setting ${flag}`);
    assert.equal(args[args.indexOf("--user") + 1], "1000:1000");
    assert(args.some(a => a.includes("dst=/source,readonly")));
    assert.equal(calls.at(-1).args[0], "rm");
    now += 50000;
    await assert.rejects(client.execute(request), /five-minute/);
    assert.equal(calls.length, 2);
  }, () => now);
}));

test("an expired inherited deadline never resolves a source or launches Docker", async () => {
  let touched = false;
  const client = createRunner({ resolveSource: async () => { touched = true; return "/unused"; } });
  await assert.rejects(withAnalysisDeadline(Date.now() - 1, () => client.execute(request)), /five-minute/);
  assert.equal(touched, false);
});

test("native failure evidence survives nonzero exit and output incompleteness", () => temporary(async source => {
  await fs.writeFile(path.join(source, "owned.c"), "void owned(void) {}\n");
  const client = createRunner({ resolveSource: async () => source, run: async args =>
    args[0] === "rm" ? receipt : { ...receipt, code: 10, outputLimit: true,
      stdout: '<cprover><result property="owned.assertion.1" status="FAILURE"><description>owned failure</description></result></cprover>' } });
  const result = await client.execute({ ...request, tool: "cbmc", operation: "verify" });
  assert.equal(result.checks[0].status, "failed");
  assert.equal(result.checks[0].propertyId, "owned.assertion.1");
  assert.equal(result.evidenceIncomplete, true);
  assert.equal(result.termination, "error");
}));

test("launch exceptions and timeout receipts always trigger cleanup without retries", () => temporary(async source => {
  for (const mode of ["exception", "timeout"]) {
    const commands = [];
    const client = createRunner({ resolveSource: async () => source, run: async args => {
      commands.push(args[0]);
      if (args[0] === "rm") return receipt;
      if (mode === "exception") throw new Error("Owned launch failure");
      return { ...receipt, timedOut: true };
    } });
    if (mode === "exception") await assert.rejects(client.execute(request), /Owned launch/);
    else assert.equal((await client.execute(request)).termination, "timeout");
    assert.deepEqual(commands, ["run", "rm"]);
  }
}));

for (const names of [["config"], ["config.toml"], ["config", "config.toml"]]) {
  test(`preparation sanitizes ${names.join(" and ")} before any online Cargo`, () => temporary(async source => {
    await fs.mkdir(path.join(source, ".cargo"));
    const unsafe = '[net]\ngit-fetch-with-cli=true\n[env]\nGIT_SSH_COMMAND="untrusted-command"\nPATH="/source/bin"\nHTTP_PROXY="http://owned.invalid"\n';
    for (const name of names) await fs.writeFile(path.join(source, ".cargo", name), unsafe);
    let output, copied;
    const client = createRunner({ resolveSource: async () => source, run: async (args, timeout) => {
      if (args[0] === "inspect") return { ...receipt, stdout: '{"OOMKilled":false,"Error":""}' };
      if (args[0] !== "run") return receipt;
      assert(timeout > 0 && timeout <= 17000, "preparation inherits the caller's remaining time");
      assert(args.includes("--network=bridge") && args.includes("CARGO_HOME=/cargo-cache"));
      assert.equal(args.at(-1), PREPARE_SCRIPT);
      assert(PREPARE_SCRIPT.indexOf('cp "/prepared/preparation-$config" ".cargo/$config"') < PREPARE_SCRIPT.indexOf("cargo vendor"));
      const mount = destination => args.find(a => a.includes(`dst=${destination}`)).slice("type=bind,src=".length).split(",dst=")[0];
      output = mount("/prepared"); copied = mount("/source");
      assert.notEqual(copied, source);
      for (const name of names) {
        const sanitized = await fs.readFile(path.join(output, `preparation-${name}`), "utf8");
        assert.doesNotMatch(sanitized, /\[env\]|GIT_SSH_COMMAND|untrusted-command|HTTP_PROXY|\/source\/bin/);
      }
      await fs.writeFile(path.join(output, "vendor-config.toml"), "");
      return receipt;
    } });
    const result = await client.execute({ ...request, operation: "prepare", allowNetwork: true, remainingMs: 17000 });
    assert.equal(result.termination, "completed");
    assert.equal(result.checks, null);
    for (const name of names) assert.equal(await fs.readFile(path.join(source, ".cargo", name), "utf8"), unsafe);
    for (const target of [output, copied]) assert.equal(await fs.stat(target).then(() => true, () => false), false);
  }));
}

test("unconsented preparation and executable Cargo configuration launch no container", () => temporary(async source => {
  await fs.mkdir(path.join(source, ".cargo"));
  await fs.writeFile(path.join(source, ".cargo/config.toml"), '[build]\nrustc-wrapper="owned-wrapper"\n');
  let launched = false;
  const client = createRunner({ resolveSource: async () => source, run: async () => { launched = true; return receipt; } });
  await assert.rejects(client.execute({ ...request, operation: "prepare" }), /explicit network consent/);
  await assert.rejects(client.execute({ ...request, operation: "prepare", allowNetwork: true }), /executable/);
  assert.equal(launched, false);
}));

test("worker source identity matches the published 0.1.0 release manifest", async () => {
  const manifest = JSON.parse(await fs.readFile(path.join(root, "release/image-release.json"), "utf8"));
  for (const [file, key] of [["Dockerfile", "dockerfileSha256"], ["entrypoint.sh", "entrypointSha256"]]) {
    const bytes = await fs.readFile(path.join(root, "kani-worker", file));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), manifest[key]);
  }
  assert.equal(manifest.status, "published");
  assert.equal(manifest.approvedRegistryRepository, "docker.io/rahulskumar/bb-kani-worker");
  assert.equal(manifest.registryDigest, "sha256:128aad77148eec2b1e26d34c6fafa3eb84a6c380711abac9935cdf441b9cda01");
  assert.equal(manifest.cbmcRegistryRepository, "docker.io/rahulskumar/bb-cbmc-worker");
  assert.equal(manifest.cbmcRegistryDigest, "sha256:217db104dee1a4a208be4de1f30e7ab03e9b53d69b395be1bd92bc2cecc4dd3a");
});

test("compiled distribution has no incremental compiler cache", async () => {
  async function visit(directory) {
    for (const file of await fs.readdir(directory, { withFileTypes: true })) {
      if (file.isDirectory()) await visit(path.join(directory, file.name));
      else assert(!file.name.endsWith(".tsbuildinfo"), "build caches are not release artifacts");
    }
  }
  await visit(path.join(root, "dist"));
});
