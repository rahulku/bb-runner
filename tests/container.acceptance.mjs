// Owned fixtures only; running this file without the opt-in wrapper fails.
import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createRunner, RUNNER_PROTOCOL, withAnalysisDeadline } from "../dist/index.js";
import { capture } from "../dist/runtime.js";
import { CONTAINER_FLAGS } from "../dist/platform.js";
const imageId = process.env.BUGSBUDDY_RUNNER_ACCEPTANCE_IMAGE;
if (!/^sha256:[a-f0-9]{64}$/.test(imageId ?? ""))
  throw new Error("Use pnpm test:container with an explicitly installed local image ID.");
const fixtures = fileURLToPath(new URL("./fixtures/", import.meta.url));
const receiptPath = fileURLToPath(new URL("../generated-artifacts/container-evidence.json", import.meta.url));
const evidence = { imageId, startedAt: new Date().toISOString(), commands: [], operations: [] };
async function recordedCapture(args, ...rest) {
  const result = await capture(args, ...rest);
  evidence.commands.push({ args, timeoutMs: rest[0], result });
  return result;
}
async function snapshot(directory) {
  const files = {};
  for (const entry of (await fs.readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      for (const [name, hash] of Object.entries(await snapshot(full))) files[`${entry.name}/${name}`] = hash;
    } else {
      assert(entry.isFile(), "owned fixtures must contain regular files only");
      files[entry.name] = createHash("sha256").update(await fs.readFile(full)).digest("hex");
    }
  }
  return files;
}
function complete(result) {
  assert.equal(result.termination, "completed", JSON.stringify(result));
  assert.equal(result.evidenceIncomplete, false, "incomplete native execution is not acceptance");
}

test("pinned Kani image and host runner acceptance", { timeout: 1700000 }, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "bugsbuddy-native-acceptance-"));
  try {
    const image = await recordedCapture(["image", "inspect", imageId], 15000);
    assert.equal(image.code, 0, image.stderr);
    const [installed] = JSON.parse(image.stdout);
    assert.equal(installed.Id, imageId);
    assert.equal(installed.Os, "linux");
    assert.equal(installed.Architecture, "amd64");
    // Build/test operations can create lockfiles inside the container only;
    // none of these tests has network consent.
    await fs.chmod(directory, 0o755);
    for (const name of ["safe", "bug", "compile-error"])
      await fs.cp(path.join(fixtures, name), path.join(directory, name), { recursive: true });
    evidence.sourceBefore = await snapshot(directory);
    const containers = [];
    const runner = createRunner({
      resolveSource: async handle => {
        if (!["safe", "bug", "compile-error"].includes(handle)) throw new Error("Unknown owned fixture.");
        return path.join(directory, handle);
      },
      run: async (args, ...rest) => {
        if (args[0] === "run") containers.push(args[args.indexOf("--name") + 1]);
        return recordedCapture(args, ...rest);
      },
    });
    const execute = async (operation, source = "safe") => {
      const result = await runner.execute({
        protocol: RUNNER_PROTOCOL, id: `owned-${source}-${operation}`, source,
        tool: "kani", operation, expectedImageId: imageId, remainingMs: 300000, allowNetwork: false,
      });
      evidence.operations.push({ operation, source, result });
      return result;
    };
    await t.test("installed image reports the pinned Kani version", async () => {
      const result = await execute("probe");
      complete(result);
      assert.match(result.stdout, /0\.68\.0/);
    });
    await t.test("real execution inherits the global deadline and expired parents launch nothing", async () => {
      const before = evidence.commands.length;
      const deadlineAt = Date.now() + 60000;
      const result = await withAnalysisDeadline(deadlineAt, () => execute("probe"));
      complete(result);
      const launch = evidence.commands.slice(before).find(command => command.args[0] === "run");
      assert(launch, "a real Docker launch must exercise the inherited allocation");
      assert(launch.timeoutMs > 0 && launch.timeoutMs <= 60000,
        "the runner must not replace the inherited allocation with a fresh five minutes");
      const after = evidence.commands.length;
      await assert.rejects(
        withAnalysisDeadline(Date.now() - 1, () => execute("probe")), /five-minute/);
      assert.equal(evidence.commands.length, after, "an expired parent must launch no Docker commands");
      evidence.inheritedDeadline = { deadlineAt, launchTimeoutMs: launch.timeoutMs, expiredParentLaunchedNothing: true };
    });
    await t.test("owned crate builds and its existing test passes offline", async () => {
      for (const operation of ["build", "test"]) {
        const result = await execute(operation);
        complete(result);
        assert.equal(result.checks, null, "compilation and unit tests are not native verification verdicts");
      }
    });
    await t.test("automatic verification retains native success evidence", async () => {
      const result = await execute("verify");
      complete(result);
      assert(result.checks?.some(c => c.status === "verified"), "native success must be present, not inferred from exit status");
      assert(!result.checks.some(c => c.status === "failed"));
    });
    await t.test("owned divide-by-zero retains native failure evidence", async () => {
      const result = await execute("verify", "bug");
      assert.equal(result.evidenceIncomplete, false, "a partial failing run is not full acceptance");
      assert.equal(result.termination, "error");
      assert.notEqual(result.exitCode, 0);
      assert(result.checks?.some(c => c.status === "failed"), JSON.stringify(result));
    });
    await t.test("a compiler rejection is not a bug finding", async () => {
      const result = await execute("build", "compile-error");
      assert.equal(result.termination, "error");
      assert.equal(result.evidenceIncomplete, false);
      assert.equal(result.checks, null);
      assert.match(result.stdout + result.stderr, /error\[E0308\]/);
    });
    await t.test("actual container user, mounts, root filesystem and network are restricted", async () => {
      const name = `bugsbuddy-isolation-${randomUUID()}`;
      containers.push(name);
      try {
        const result = await recordedCapture(["run", "--rm", "--name", name, ...CONTAINER_FLAGS,
          "--mount", `type=bind,src=${path.join(directory, "safe")},dst=/source,readonly`,
          "--workdir", "/workspace", "--entrypoint", "/bin/sh", imageId, "-eu", "-c",
          'test "$(id -u)" = 1000; test ! -w /source/src/lib.rs; if touch /owned-root-write 2>/dev/null; then exit 1; fi; grep -Eq "^NoNewPrivs:[[:space:]]+1$" /proc/self/status; grep -Eq "^CapEff:[[:space:]]+0+$" /proc/self/status; test "$(wc -l < /proc/net/route)" -le 1; echo owned-isolation-ok'],
        300000, name);
        assert.equal(result.code, 0, result.stderr);
        assert.match(result.stdout, /owned-isolation-ok/);
      } finally { await recordedCapture(["rm", "-f", name], 8000); }
    });
    await t.test("timeout kills an owned sleeping container and cleanup removes it", async () => {
      const name = `bugsbuddy-timeout-${randomUUID()}`;
      containers.push(name);
      try {
        let finished = false;
        const pending = recordedCapture(["run", "--rm", "--name", name, ...CONTAINER_FLAGS,
          "--entrypoint", "/bin/sh", imageId, "-c", "sleep 60"], 10000, name)
          .finally(() => { finished = true; });
        // Observe real execution, not merely a Docker CLI which timed out at startup.
        let running;
        try {
          for (let attempt = 0; attempt < 20 && !finished; attempt++) {
            const inspection = await recordedCapture(["inspect", name], 1000);
            if (inspection.code === 0) {
              const [container] = JSON.parse(inspection.stdout);
              if (container.State.Running) { running = container; break; }
            }
            await delay(200);
          }
        } finally {
          // Always await the timeout path before fallback cleanup, even if inspection fails.
          evidence.timeoutResult = await pending;
        }
        assert(running, "the owned sleeping container must actually start");
        assert.equal(running.Image, imageId);
        assert.equal(running.HostConfig.NetworkMode, "none");
        assert.equal(running.HostConfig.ReadonlyRootfs, true);
        assert.equal(running.Config.User, "1000:1000");
        const result = evidence.timeoutResult;
        assert.equal(result.timedOut, true);
        const removed = await recordedCapture(["inspect", name], 8000);
        assert.notEqual(removed.code, 0, "timeout itself must remove the container before fallback cleanup");
        assert.match(removed.stderr, /No such (?:object|container)/i);
      } finally { await recordedCapture(["rm", "-f", name], 8000); }
    });
    await t.test("all recorded containers were removed and original source was not modified", async () => {
      for (const name of containers) {
        const result = await recordedCapture(["inspect", name], 8000);
        assert.notEqual(result.code, 0, `container leaked: ${name}`);
        assert.match(result.stderr, /No such (?:object|container)/i,
          "an unavailable Docker daemon is not proof that cleanup succeeded");
      }
      evidence.sourceAfter = await snapshot(directory);
      assert.deepEqual(evidence.sourceAfter, evidence.sourceBefore);
    });
  } finally {
    evidence.finishedAt = new Date().toISOString();
    try {
      await fs.mkdir(path.dirname(receiptPath), { recursive: true });
      await fs.writeFile(receiptPath, JSON.stringify(evidence, null, 2) + "\n");
    } finally { await fs.rm(directory, { recursive: true, force: true }); }
  }
});
