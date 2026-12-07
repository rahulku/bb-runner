import { AsyncLocalStorage } from "node:async_hooks";
import { ANALYSIS_TIMEOUT_MS } from "./policy";
export { ANALYSIS_TIMEOUT_MS, ANALYSIS_TIMEOUT_SECONDS } from "./policy";
const current = new AsyncLocalStorage<{ started: number; now: () => number; budget: number }>();
export class AnalysisDeadlineExceeded extends Error {
  constructor() {
    super("The five-minute total analysis limit was reached. Completed results are retained; unfinished checks are incomplete. Additional analysis requires an explicit request.");
    this.name = "AnalysisDeadlineExceeded";
  }
}
export function analysisElapsedMs() {
  const clock = current.getStore();
  return clock ? Math.max(0, clock.now() - clock.started) : 0;
}
export function analysisRemainingMs() {
  const clock = current.getStore();
  return Math.max(0, (clock?.budget ?? ANALYSIS_TIMEOUT_MS) - analysisElapsedMs());
}
export function analysisBudgetTiming() {
  const clock = current.getStore();
  if (!clock) return undefined;
  return { startedAt: clock.started, deadlineAt: clock.started + clock.budget };
}
export async function withAnalysisProgress<T>(work: () => Promise<T>, notify?: (message: string) => void): Promise<T> {
  const tick = () => notify?.(`BugsBuddy budget: ${analysisRemainingMs()}`);
  tick();
  const timer = setInterval(tick, 1000);
  timer.unref();
  try { return await work(); }
  finally { clearInterval(timer); tick(); notify?.("BugsBuddy budget: stopped"); }
}
export function analysisTimeout(requestedMs: number) {
  const remaining = analysisRemainingMs();
  if (remaining <= 0) throw new AnalysisDeadlineExceeded();
  return Math.max(1, Math.min(requestedMs, remaining));
}
export function withAnalysisBudget<T>(work: () => Promise<T>, now = Date.now): Promise<T> {
  if (current.getStore()) return work();
  return current.run({ started: now(), now, budget: ANALYSIS_TIMEOUT_MS }, work);
}
/** Carry the original absolute deadline across the CLI-to-service boundary.
 * This cannot create a fresh allocation or extend an existing analysis.
 */
export function withAnalysisDeadline<T>(deadlineAt: number, work: () => Promise<T>, now = Date.now): Promise<T> {
  const clock = current.getStore();
  const started = clock?.started ?? now();
  const budget = Math.max(0, Math.min(clock?.budget ?? ANALYSIS_TIMEOUT_MS, deadlineAt - started));
  return current.run({ started, now: clock?.now ?? now, budget }, work);
}
