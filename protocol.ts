import { z } from "zod";
export const RUNNER_PROTOCOL = "bugsbuddy.runner/1" as const;
/** Source handles are resolved only by a trusted host, never used as host paths. */
export const RunnerRequestSchema = z.object({
  protocol: z.literal(RUNNER_PROTOCOL),
  id: z.string().min(1).max(120),
  source: z.string().regex(/^[A-Za-z0-9_-]{1,120}$/),
  operation: z.enum(["verify", "build", "test", "prepare", "probe"]),
  tool: z.enum(["kani", "cbmc"]).default("kani"),
  remainingMs: z.number().int().min(1).max(300000),
  expectedImageId: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  package: z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,99}$/).optional(),
  allowNetwork: z.boolean().default(false),
}).strict().superRefine((r, ctx) => {
  if (r.allowNetwork && r.operation !== "prepare") ctx.addIssue({ code: "custom", message: "Only explicitly consented preparation can use network." });
  if (r.tool !== "kani" && r.operation !== "verify" && r.operation !== "probe") ctx.addIssue({ code: "custom", message: "Build, test and preparation operations currently support Rust only." });
});
export type RunnerRequest = z.infer<typeof RunnerRequestSchema>;
export type RunnerResponse = {
  protocol: typeof RUNNER_PROTOCOL; id: string; imageId: string; platform: "linux/amd64";
  elapsedMs: number; termination: "completed" | "timeout" | "interrupted" | "error";
  stdout: string; stderr: string; exitCode: number | null;
  checks: import("./verification-types").VerificationFunction[] | null;
  evidenceIncomplete: boolean;
};
