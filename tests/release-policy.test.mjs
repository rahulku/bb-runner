import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { sourceFingerprint, validateRelease } from "../scripts/release-policy.mjs";

const fingerprint = `sha256:${"a".repeat(64)}`;
const input = { publish: "true", version: "0.1.0", namespace: "test-owner", ref: "refs/tags/v0.1.0" };
const approved = () => ({
  schema: "bugsbuddy.runner-publication-approval/1",
  enabled: true, version: "0.1.0", namespace: "test-owner", sourceFingerprint: fingerprint,
  redistribution: { reviewed: true, noticeBundleUrl: "https://github.com/test-owner/runner/releases/notices",
    correspondingSourceUrl: "https://github.com/test-owner/runner/releases/source" },
  security: { reviewed: true, knownLimitationsAccepted: true,
    reviewUrl: "https://github.com/test-owner/runner/releases/review" },
});

test("candidate-only runs need no destination or publication waiver", () => {
  assert.equal(validateRelease({ publish: "false", version: "0.1.0" }, {}).publish, "false");
  for (const version of ["latest", "../escape", "0.1.0\npublish=true", "0.1.0;echo bad"])
    assert.throws(() => validateRelease({ publish: "false", version }, {}));
  assert.throws(() => validateRelease({ ...input, publish: undefined }, approved(), fingerprint));
});

test("publication fails closed for every unresolved approval requirement", () => {
  assert.equal(validateRelease(input, approved(), fingerprint).publish, "true");
  for (const change of [
    p => { p.enabled = false; }, p => { p.version = "0.2.0"; },
    p => { p.namespace = "other-owner"; }, p => { p.sourceFingerprint = `sha256:${"b".repeat(64)}`; },
    p => { p.redistribution.reviewed = false; }, p => { p.redistribution.noticeBundleUrl = null; },
    p => { p.redistribution.correspondingSourceUrl = "https://example.com/source"; },
    p => { p.security.reviewed = false; }, p => { p.security.knownLimitationsAccepted = false; },
    p => { p.security.reviewUrl = "https://user:password@github.com/review"; },
    p => { p.security.reviewUrl = "https://github.com/review?token=secret"; },
  ]) {
    const policy = approved(); change(policy);
    assert.throws(() => validateRelease(input, policy, fingerprint));
  }
  assert.throws(() => validateRelease({ ...input, ref: "refs/heads/main" }, approved(), fingerprint));
  assert.throws(() => validateRelease({ ...input, namespace: "owner/repository" }, approved(), fingerprint));
});

test("committed publication metadata is explicit and cannot bypass the policy", async () => {
  const policy = JSON.parse(await fs.readFile(new URL("../release/publication-approval.json", import.meta.url)));
  assert.equal(typeof policy.enabled, "boolean");
  if (!policy.enabled) assert.throws(() => validateRelease(input, policy, fingerprint));
  else validateRelease({ publish: "true", version: policy.version, namespace: policy.namespace,
    ref: `refs/tags/v${policy.version}` }, policy, await sourceFingerprint());
});

test("source approval excludes itself and build outputs, but binds worker and host source bytes", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "runner-release-policy-"));
  try {
    await fs.mkdir(path.join(root, "release"));
    await fs.writeFile(path.join(root, "worker.ts"), "owned source\n");
    const before = await sourceFingerprint(root);
    await fs.writeFile(path.join(root, "release/publication-approval.json"), '{"enabled":true}');
    await fs.mkdir(path.join(root, "dist"));
    await fs.writeFile(path.join(root, "dist/output.js"), "generated");
    assert.equal(await sourceFingerprint(root), before);
    await fs.writeFile(path.join(root, "worker.ts"), "changed source\n");
    assert.notEqual(await sourceFingerprint(root), before);
    await fs.symlink("/outside-source", path.join(root, "escape"));
    await assert.rejects(sourceFingerprint(root), /non-regular/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
