/** Portable native evidence contract, version 1. No generated web DTO dependency. */
export type CounterexampleStep = {
  kind: "input" | "assignment" | "output" | "function_call" | "function_return" | "failure";
  name?: string; value?: string; type?: string; filePath?: string; lineNumber?: number;
  functionName?: string; description?: string;
};
export type Counterexample = {
  status: "available" | "partial" | "unavailable"; reason: string;
  inputs: { name: string; value: string; type?: string }[]; steps: CounterexampleStep[];
};
export type ProofCoverageTarget = {
  name: string; kind: "harness" | "function" | "source_file";
  status: "verified" | "failed" | "skipped" | "unsupported" | "unknown"; detail: string;
};
export type ProofCoverage = {
  version: 1; sourceRevision: string; harnessSha256?: string; workerImage: string;
  toolVersions: string[]; inventoryComplete: boolean; targets: ProofCoverageTarget[];
  bounds: string[]; assumptions: string[]; limitations: string[];
  /** Legacy service adapter metadata; never populated by native execution. */
  analysisPipelineSummary?: { [key: string]: unknown };
  analysisEvidenceObjectPath?: string;
};
export type RustRunConfig = {
  scope: { kind: "repository" | "crate" | "module" | "function" | "reviewed_harness"; package?: string; target?: string };
  budget: { timeoutSeconds: number; harnessTimeoutSeconds: number; unwind: number };
};
