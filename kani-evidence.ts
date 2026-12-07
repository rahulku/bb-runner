import { parseCbmcChecks } from "./cbmc-parser";
import type { VerificationFunction } from "./verification-types";

export const KANI_EVIDENCE_MARKER = "\nBUGSBUDDY_KANI_EVIDENCE_BEGIN\n";

function harnessBlocks(output: string) {
  const headers = [...output.matchAll(/^(?:Checking harness [^\r\n]+|Autoharness: Checking function [^\r\n]+)\r?$/gm)];
  return headers.map((header, index) => ({
    key: header[0].trim(),
    output: output.slice(header.index!, headers[index + 1]?.index ?? output.length),
  }));
}

/** Supplementary raw results may supply evidence, never change native verdicts.
 * Repeated harness identities or property IDs are ambiguous and stay unavailable.
 */
export function attachKaniEvidence(
  output: string,
  parseNative: (output: string) => VerificationFunction[],
): VerificationFunction[] | undefined {
  const marker = output.indexOf(KANI_EVIDENCE_MARKER);
  if (marker === -1) return undefined;
  const native = output.slice(0, marker);
  const primaryBlocks = harnessBlocks(native);
  const evidenceBlocks = harnessBlocks(output.slice(marker + KANI_EVIDENCE_MARKER.length));
  if (!primaryBlocks.length) return parseNative(native);
  return primaryBlocks.flatMap((primary) => {
    const checks = parseNative(primary.output);
    const candidates = evidenceBlocks.filter((block) => block.key === primary.key);
    if (candidates.length !== 1 || primaryBlocks.filter((block) => block.key === primary.key).length !== 1) return checks;
    // A worker invocation must contribute exactly one cprover document.
    if ((candidates[0].output.match(/<cprover(?:\s|>)/g) ?? []).length !== 1) return checks;
    const evidence = parseCbmcChecks(candidates[0].output);
    for (const check of checks) {
      if (check.status !== "failed" || !check.propertyId) continue;
      if (checks.filter((candidate) => candidate.propertyId === check.propertyId).length !== 1) continue;
      const matches = evidence.filter((candidate) =>
        candidate.status === "failed" && candidate.propertyId === check.propertyId &&
        candidate.name === check.name && candidate.filePath === check.filePath &&
        candidate.lineNumber === check.lineNumber);
      if (matches.length !== 1 || !matches[0].counterexample) continue;
      check.counterexample = {
        ...matches[0].counterexample,
        reason: `Collected in a supplementary run of this harness. ${matches[0].counterexample.reason}`,
      };
    }
    return checks;
  });
}
