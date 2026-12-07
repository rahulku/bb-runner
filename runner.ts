import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { RunnerRequestSchema, RUNNER_PROTOCOL, type RunnerRequest, type RunnerResponse } from "./protocol";
import { capture } from "./runtime";
import { CONTAINER_FLAGS } from "./platform";
import { withAnalysisBudget, withAnalysisDeadline, analysisTimeout } from "./budget";
import { WORKER_SCRIPT } from "./cbmc-runner";
import { prepareRust } from "./prepare-rust";
import { parseKaniChecks } from "./kani-runner";
import { parseCbmcChecks } from "./cbmc-parser";

export type RunnerClient = { execute(request: RunnerRequest): Promise<RunnerResponse> };
/** An embedding host grants handles to materialized snapshots. No arbitrary path,
 * Docker arguments or shell script is accepted in the serializable protocol. */
export function createRunner(options: {
  resolveSource(handle: string): Promise<string>;
  run?: typeof capture;
}): RunnerClient {
  const run = options.run ?? capture;
  return { execute: value => withAnalysisBudget(async () => {
    const started = Date.now(), request = RunnerRequestSchema.parse(value);
    return withAnalysisDeadline(started + request.remainingMs, async () => {
      analysisTimeout(1);
      const root = await fs.realpath(await options.resolveSource(request.source));
      if (!(await fs.stat(root)).isDirectory() || /[,\r\n]/.test(root)) throw new Error("Invalid authorized source directory.");
      if (request.operation === "prepare") {
        if (!request.allowNetwork) throw new Error("Dependency preparation requires explicit network consent.");
        // Reuse the hardened preparation adapter rather than maintain a second
        // network-enabled Cargo launcher. It overlays sanitized configurations
        // before Cargo starts and uses a fresh constrained Cargo cache.
        // That adapter merges offline build settings back into its input, so
        // give it a disposable copy, never the caller's immutable snapshot.
        const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "bugsbuddy-runner-preparation-"));
        try {
          await fs.chmod(temporary, 0o755);
          const prepared = path.join(temporary, "source");
          await fs.cp(root, prepared, { recursive: true, dereference: false });
          await prepareRust(prepared, path.join(temporary, "dependencies"), request.expectedImageId,
            (args, timeout, ...rest) => run(args,
              ["rm", "inspect"].includes(args[0]) ? timeout : analysisTimeout(Math.min(request.remainingMs, timeout)),
              ...rest));
          return {
            protocol: RUNNER_PROTOCOL, id: request.id, imageId: request.expectedImageId, platform: "linux/amd64",
            elapsedMs: Date.now() - started, exitCode: 0, checks: null, evidenceIncomplete: false,
            stdout: "Dependency preparation completed in an isolated disposable workspace. No verification ran or reusable bundle was retained.",
            stderr: "", termination: "completed",
          };
        } finally { await fs.rm(temporary, { recursive: true, force: true }); }
      }
      const name = `bugsbuddy-runner-${randomUUID()}`;
      const packageArgs = request.package ? ` --package ${request.package}` : "";
      const args = ["run", "--rm", "--init", "--name", name, ...CONTAINER_FLAGS];
      let script: string | undefined;
      if (request.operation === "probe") {
        script = request.tool === "kani" ? "cargo kani --version" : "cbmc --version";
      } else if (request.operation === "build" || request.operation === "test") {
        script = `cp -R /source/. /workspace/; cargo ${request.operation} --offline --lib${packageArgs}`;
      }
      args.push("--mount", `type=bind,src=${root},dst=/source,readonly`, "--workdir", "/workspace");
      if (request.package) args.push("--env", `BUGSBUDDY_KANI_PACKAGE=${request.package}`);
      args.push("--env", "RUSTUP_TOOLCHAIN=nightly-2026-08-21", "--env", "RUSTUP_AUTO_INSTALL=0");
      if (script) args.push("--entrypoint", "/bin/sh", request.expectedImageId, "-eu", "-c", script);
      else if (request.tool === "kani") args.push(request.expectedImageId);
      else {
        const files = (await fs.readdir(root)).filter(f => /\.(c|cc|cpp|cxx)$/.test(f)).sort();
        if (!files.length || files.length > 100) throw new Error("Select a supported C/C++ source snapshot.");
        args.push("--entrypoint", "/bin/sh", request.expectedImageId, "-eu", "-c", WORKER_SCRIPT, "bugsbuddy", ...files.map(f => path.posix.join("/source", f)));
      }
      let result: Awaited<ReturnType<typeof capture>>;
      try { result = await run(args, analysisTimeout(request.remainingMs), name); }
      finally { await run(["rm", "-f", name], 8000).catch(() => {}); }
      let checks: RunnerResponse["checks"] = null, parseFailed = false;
      if (request.operation === "verify") {
        try { checks = request.tool === "kani" ? parseKaniChecks(result.stdout) : parseCbmcChecks(result.stdout); }
        catch { checks = []; parseFailed = true; }
      }
      return {
        protocol: RUNNER_PROTOCOL, id: request.id, imageId: request.expectedImageId, platform: "linux/amd64",
        elapsedMs: Date.now() - started, exitCode: result.code, stdout: result.stdout, stderr: result.stderr,
        checks, evidenceIncomplete: parseFailed || result.outputLimit || !!result.logError || result.timedOut ||
          result.interrupted || !!result.signal || !!result.spawnError || request.operation === "verify" && !checks?.length,
        termination: result.timedOut ? "timeout" : result.interrupted ? "interrupted"
          : result.code !== 0 || result.outputLimit || result.logError || result.signal ? "error" : "completed",
      };
    });
  }) };
}
