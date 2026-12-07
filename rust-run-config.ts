import { z } from "zod";
import type { RustRunConfig } from "./types";
import { ANALYSIS_TIMEOUT_SECONDS, analysisRemainingMs } from "./analysis-budget";

const identifier = "[A-Za-z_][A-Za-z0-9_]*";
const scopeSchema = z.object({
  kind: z.enum(["repository", "crate", "module", "function", "reviewed_harness"]),
  package: z.string().max(100).regex(/^[A-Za-z_][A-Za-z0-9_-]*$/).optional(),
  target: z.string().max(200).regex(new RegExp(`^${identifier}(::${identifier})*$`)).optional(),
}).strict();
const configSchema = z.object({
  scope: scopeSchema,
  budget: z.object({
    timeoutSeconds: z.number().int().min(30).max(ANALYSIS_TIMEOUT_SECONDS),
    harnessTimeoutSeconds: z.number().int().min(1).max(ANALYSIS_TIMEOUT_SECONDS),
    unwind: z.number().int().min(1).max(64),
  }).strict(),
}).strict();

export const DEFAULT_RUST_BUDGET = { timeoutSeconds: ANALYSIS_TIMEOUT_SECONDS, harnessTimeoutSeconds: ANALYSIS_TIMEOUT_SECONDS, unwind: 10 };

/** Validate the raw request too: generated schemas may strip unknown fields. */
export function resolveRustConfig(raw: unknown, reviewedHarness?: string): RustRunConfig {
  const config = configSchema.parse(raw ?? {
    scope: reviewedHarness ? { kind: "reviewed_harness", target: reviewedHarness } : { kind: "repository" },
    budget: DEFAULT_RUST_BUDGET,
  });
  const { scope, budget } = config;
  if (reviewedHarness) {
    if (scope.kind !== "reviewed_harness" || scope.target !== reviewedHarness || scope.package) {
      throw new Error("A reviewed run must select only its exact reviewed harness.");
    }
  } else if (scope.kind === "reviewed_harness") {
    throw new Error("Reviewed harness scope requires the reviewed source and acknowledgement.");
  }
  if (scope.kind === "crate" && (!scope.package || scope.target)) {
    throw new Error("Crate scope requires a package name and no function target.");
  }
  if ((scope.kind === "module" || scope.kind === "function") && (!scope.target || !scope.target.includes("::"))) {
    throw new Error("Use a fully qualified Rust path including the crate name.");
  }
  if (scope.kind === "repository" && (scope.target || scope.package)) {
    throw new Error("Repository scope cannot include a target or package.");
  }
  // Accept old clients' bounded numeric fields, but do not allocate stage time.
  // Persist the effective global policy instead of a misleading legacy request.
  return { ...config, budget: { ...budget, timeoutSeconds: ANALYSIS_TIMEOUT_SECONDS, harnessTimeoutSeconds: ANALYSIS_TIMEOUT_SECONDS } };
}

export function rustWorkerEnvironment(config: RustRunConfig): string[] {
  const { scope, budget } = config;
  const values: Record<string, string> = {
    BUGSBUDDY_KANI_SCOPE: scope.kind,
    // Override Kani's own default per-harness ceiling with the shared time left.
    // The host cancels the entire container at the same original deadline.
    BUGSBUDDY_KANI_CHECK_TIMEOUT: `${Math.max(1, Math.floor(analysisRemainingMs() / 1000))}s`,
    BUGSBUDDY_KANI_UNWIND: String(budget.unwind),
  };
  if (scope.package) values.BUGSBUDDY_KANI_PACKAGE = scope.package;
  if (scope.kind === "reviewed_harness") values.BUGSBUDDY_KANI_HARNESS = scope.target!;
  if (scope.kind === "function" || scope.kind === "module") {
    // Validated identifiers only, not user-supplied regular expressions.
    values.BUGSBUDDY_KANI_INCLUDE = `^${scope.target}${scope.kind === "function" ? "$" : "::"}`;
  }
  return Object.entries(values).flatMap(([key, value]) => ["--env", `${key}=${value}`]);
}
