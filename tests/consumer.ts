import { createRunner, RUNNER_PROTOCOL, type RunnerRequest, type RunnerResponse } from "@workspace/native-runner";
import { withAnalysisBudget } from "@workspace/native-runner/budget";

const request: RunnerRequest = {
  protocol: RUNNER_PROTOCOL, id: "type-check", source: "owned",
  operation: "verify", tool: "kani", remainingMs: 300000,
  expectedImageId: `sha256:${"a".repeat(64)}`, allowNetwork: false,
};
const client = createRunner({ resolveSource: async () => "/owned-snapshot" });
const response: Promise<RunnerResponse> = withAnalysisBudget(() => client.execute(request));
void response;
// @ts-expect-error public requests do not accept shell operations.
const invalid: RunnerRequest["operation"] = "shell";
void invalid;
