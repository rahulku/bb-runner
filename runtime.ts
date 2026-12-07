import { spawn } from "node:child_process";
import { openLogs, VERIFICATION_EXCERPT_LIMIT, type LogOptions } from "./log-files";
import { compactKaniSelectionOutput } from "./kani-selection-output";
import { analysisTimeout } from "./budget";
import { nativeExecutionAdapter } from "./capabilities";

// A pool can have eight captures plus concurrent Docker cleanup commands.
// Multiplex signals rather than adding per-command process listeners.
const interruptions = new Set<() => void>();
const interruptCaptures = () => { for (const interrupt of [...interruptions]) interrupt(); };
function subscribeInterrupt(interrupt: () => void) {
  if (!interruptions.size) {
    process.on("SIGINT", interruptCaptures); process.on("SIGTERM", interruptCaptures);
  }
  interruptions.add(interrupt);
  return () => {
    interruptions.delete(interrupt);
    if (!interruptions.size) {
      process.removeListener("SIGINT", interruptCaptures); process.removeListener("SIGTERM", interruptCaptures);
    }
  };
}
export type Capture = {
  code: number | null; stdout: string; stderr: string; timedOut: boolean; interrupted: boolean; outputLimit: boolean;
  signal?: string | null; spawnError?: string; outputBytes?: number;
  logError?: string; logs?: ReturnType<typeof openLogs>["metadata"];
};
export type OutputObserver = (stream: "stdout" | "stderr", chunk: Buffer) => void;
export async function capture(args: string[], timeoutMs: number, container?: string, observe?: OutputObserver, logs?: LogOptions): Promise<Capture> {
  // Cleanup must remain possible after expiry. It never starts analysis work.
  if (!["rm", "inspect"].includes(args[0])) timeoutMs = analysisTimeout(timeoutMs);
  const adapter = nativeExecutionAdapter();
  if (adapter) return adapter.capture(args, timeoutMs, container, observe, logs);
  return captureProcess("docker", args, timeoutMs, container, observe, logs);
}

/** Also used by focused tests to exercise real process termination without Docker. */
export async function captureProcess(executable: string, args: string[], timeoutMs: number, container?: string, observe?: OutputObserver, logs?: LogOptions): Promise<Capture> {
  // Opening either file must succeed before starting a worker.
  const sink = logs ? openLogs(logs) : undefined;
  return new Promise(resolve => {
    const child = spawn(executable, args, { stdio: ["ignore", "pipe", "pipe"] });
    const result: Capture = { code: null, stdout: "", stderr: "", timedOut: false, interrupted: false, outputLimit: false };
    if (sink) result.logs = sink.metadata;
    let total = 0, finished = false, stopping = false;
    const stop = async () => {
      if (stopping) return;
      stopping = true;
      if (container) await capture(["rm", "-f", container], 8000).catch(() => {});
      child.kill("SIGKILL");
    };
    const interrupt = () => { result.interrupted = true; void stop(); };
    const unsubscribeInterrupt = subscribeInterrupt(interrupt);
    const timer = setTimeout(() => { result.timedOut = true; void stop(); }, timeoutMs);
    const retain = (stream: "stdout" | "stderr", chunk: Buffer) => {
      if (sink) {
        result[stream] = (result[stream] + chunk.toString("utf8")).slice(-VERIFICATION_EXCERPT_LIMIT);
        if (!result.logError) {
          try {
            if (!sink.write(stream, chunk)) {
              result.outputLimit = true;
              // Optional diagnostics may drain and discard excess output until
              // their existing deadline. Essential verification still stops.
              if (logs?.overflow !== "truncate") void stop();
            }
          } catch (error) {
            result.logError = error instanceof Error ? error.message : "Verification log write failed.";
            void stop();
          }
        }
      } else if (total <= 4 * 1024 * 1024) result[stream] += chunk.toString("utf8");
      else {
        // Keep the final available diagnostic instead of freezing the log at
        // the byte ceiling. Still terminate and never accept truncated success.
        result[stream] = (result[stream] + chunk.toString("utf8")).slice(-4 * 1024 * 1024);
        result.outputLimit = true;
        void stop();
      }
    };
    const compactor = logs?.compactKaniSelection ? compactKaniSelectionOutput(chunk => retain("stdout", chunk)) : null;
    for (const stream of ["stdout", "stderr"] as const) child[stream].on("data", (chunk: Buffer) => {
      if (finished) return;
      // Observers see original output but cannot change capture or retention.
      try { observe?.(stream, chunk); } catch { /* Progress is best-effort only. */ }
      total += chunk.length;
      if (stream === "stdout" && compactor) compactor.write(chunk);
      else retain(stream, chunk);
    });
    const finish = () => {
      if (finished) return;
      finished = true;
      compactor?.finish();
      clearTimeout(timer);
      result.outputBytes = total;
      try { sink?.close(); }
      catch (error) { result.logError = error instanceof Error ? error.message : "Verification log close failed."; }
      unsubscribeInterrupt();
      resolve(result);
    };
    child.once("error", error => { result.spawnError = error.message; result.stderr += error.message; finish(); });
    child.once("close", (code, signal) => { result.code = code; result.signal = signal; finish(); });
  });
}
