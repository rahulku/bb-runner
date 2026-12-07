import type { Capture } from "./runtime";
import { ANALYSIS_TIMEOUT_MS } from "./analysis-budget";

export type PreparationState = { oomKilled: boolean | null; error: string };
export const PREPARATION_BUDGET = {
  timeoutMs: ANALYSIS_TIMEOUT_MS, cpus: 1, memoryMiB: 2048, tmpMiB: 128,
  cargoCacheMiB: 512, workspaceMiB: 1024, outputMiB: 4,
};

export function preparationFailure(result: Capture, state: PreparationState) {
  const reason = result.timedOut ? "The shared five-minute analysis deadline was reached during preparation."
    : result.interrupted ? "Preparation was interrupted by a user or termination signal."
    : result.outputLimit ? "Preparation was stopped because its output exceeded the 4 MiB capture limit."
    : result.spawnError ? `Docker could not be started: ${result.spawnError}`
    : state.oomKilled === true ? "Docker reported that preparation was killed after running out of memory."
    : result.code === 137 || result.signal === "SIGKILL"
      ? "Preparation was force-killed. Memory exhaustion or an external stop is possible, but was not established."
    : /no space left on device|ENOSPC/i.test(result.stderr)
      ? "Preparation ran out of writable space while downloading or copying dependencies."
    : `Cargo/Docker preparation exited unsuccessfully (exit ${result.code ?? "unavailable"}).`;
  return [
    "Dependency preparation blocked; no verification ran.",
    reason,
    `Process exit: ${result.code ?? "unavailable"}; signal: ${result.signal ?? "none recorded"}; Docker OOMKilled: ${state.oomKilled === null ? "unknown" : state.oomKilled}; captured output bytes: ${result.outputBytes ?? "unknown"}.`,
    ...(state.error ? [`Docker error: ${state.error.slice(0, 700)}`] : []),
    "Preparation shares the five-minute analysis deadline; resource limits: 1 CPU, 2 GiB memory, 512 MiB Cargo cache, 128 MiB temporary directory and 1 GiB workspace.",
    ...(result.stderr ? ["Last captured stderr:", result.stderr.slice(-3000)] : []),
    ...(result.stdout ? ["Last captured stdout:", result.stdout.slice(-1000)] : []),
    "Installing Rust on the host will not change this isolated preparation stage. Do not treat this result as a pass.",
    ...(/credential|authentication|unauthorized|forbidden|\b401\b|\b403\b/i.test(result.stderr)
      ? ["No host credentials were forwarded. Private dependencies may require a reviewed offline vendor bundle."] : []),
  ].join("\n");
}
