import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const wrapper = fileURLToPath(new URL("../scripts/mac-docker-audit.mjs", import.meta.url));
test("Mac handoff audits exact Docker arguments and rejects unsafe phases before launch", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "bugsbuddy-audit-test-"));
  try {
    const docker = path.join(directory, "owned-docker");
    const audit = path.join(directory, "audit.jsonl");
    await fs.writeFile(docker, '#!/bin/sh\nprintf "owned-docker-called\\n"\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
    const invoke = (phase, args) => spawnSync(process.execPath, [wrapper, ...args], {
      encoding: "utf8", env: { ...process.env, BUGSBUDDY_REAL_DOCKER: docker,
        BUGSBUDDY_DOCKER_AUDIT: audit, BUGSBUDDY_ACCEPTANCE_PHASE: phase },
    });
    for (const args of [["pull", "owned/image"], ["build", "."],
      ["run", "--network=none", "owned/image"], ["run", "--pull=never", "owned/image"]]) {
      const result = invoke("verify", args);
      assert.equal(result.status, 2);
      assert.doesNotMatch(result.stdout, /owned-docker-called/);
    }
    for (const [phase, args] of [
      ["build", ["build", "--platform", "linux/amd64", "owned directory"]],
      ["verify", ["run", "--pull=never", "--network=none", "owned/image", "argument with spaces"]],
    ]) {
      const result = invoke(phase, args);
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(result.stdout.trim().split("\n"), ["owned-docker-called", ...args]);
    }
    const receipts = (await fs.readFile(audit, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    assert.equal(receipts.length, 6);
    assert(receipts.slice(0, 4).every(receipt => receipt.rejection));
    assert(receipts.slice(4).every(receipt => receipt.rejection === null));
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});
