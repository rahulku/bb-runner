import type { Counterexample } from "./types";

export type VerificationToolId = "kani" | "cbmc";
export type VerificationToolSelection = VerificationToolId | "auto";

export type VerificationOutcome =
  | "success"
  | "verification_failed"
  | "toolchain_error"
  | "compile_error"
  | "timeout"
  | "source_error";

export type VerificationFunction = {
  name: string;
  filePath: string;
  lineNumber: number | null;
  status: "verified" | "failed" | "skipped";
  propertyId?: string;
  counterexample?: Counterexample;
  finding?: {
    type: string;
    description: string;
  };
};

export type VerificationResult = {
  executionCommand?: string;
  proofCoverage?: import("./types").ProofCoverage;
  success: boolean;
  outcome: Exclude<VerificationOutcome, "source_error">;
  verified: VerificationFunction[];
  failed: VerificationFunction[];
  skipped: VerificationFunction[];
  stdout: string;
  stderr: string;
  rawOutput: string;
  durationMs: number;
  error?: string;
};

export type VerificationOutputStream = "stdout" | "stderr";
export type VerificationOutputListener = (
  stream: VerificationOutputStream,
  chunk: string,
) => void;