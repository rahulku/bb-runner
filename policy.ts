/** Shared browser-safe policy. Runtime clocks and workers consume this cap;
 * no stage receives an independent allocation from it.
 */
export const ANALYSIS_TIMEOUT_MS = 5 * 60 * 1000;
export const ANALYSIS_TIMEOUT_SECONDS = ANALYSIS_TIMEOUT_MS / 1000;
