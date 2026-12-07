// Offline wrapper tests. These deliberately provide no Docker executable or image.
import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
const wrapper = new URL("../scripts/test-container.mjs", import.meta.url);
async function isolated(fn) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "runner-wrapper-"));
  try {
    await fs.mkdir(path.join(root, "scripts"));
    await fs.copyFile(wrapper, path.join(root, "scripts/test-container.mjs"));
    await fn(root);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}
function invoke(root, args) {
  return spawnSync(process.execPath, [path.join(root, "scripts/test-container.mjs"), ...args], {
    encoding: "utf8", timeout: 10000, env: { ...process.env, PATH: "" },
  });
}
test("acceptance wrapper rejects mutable or missing image identities before execution", () => isolated(async root => {
  for (const args of [[], ["owned:latest"], ["sha256:bad"], [`sha256:${"a".repeat(64)}`, "extra"]]) {
    const result = invoke(root, args);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /installed-local-image-id/);
  }
  await assert.rejects(fs.stat(path.join(root, "generated-artifacts")), { code: "ENOENT" });
}));
test("failed suite startup retains its failure but removes stale acceptance evidence", () => isolated(async root => {
  const output = path.join(root, "generated-artifacts");
  await fs.mkdir(output);
  for (const file of ["container-acceptance.tap", "container-evidence.json"])
    await fs.writeFile(path.join(output, file), "owned-stale-receipt");
  // There is intentionally no suite file. This tests a real Node startup
  // failure without invoking a native worker or disguising it as acceptance.
  const result = invoke(root, [`sha256:${"a".repeat(64)}`]);
  assert.equal(result.error, undefined);
  assert.notEqual(result.status, 0);
  const tap = await fs.readFile(path.join(output, "container-acceptance.tap"), "utf8");
  assert.doesNotMatch(tap, /owned-stale-receipt/);
  assert.match(tap, /container\.acceptance\.mjs/);
  await assert.rejects(fs.stat(path.join(output, "container-evidence.json")), { code: "ENOENT" });
}));
