// Source bytes, not an execution trace or an approved caller specification.
export type HarnessFile = { content: string; sha256: string };
export type AutomaticHarness = {
  schema: 'bugsbuddy.automatic-harness/1';
  imageId: string; sourceSha256: string; target: string; crate: string; package: string;
  unwind: number; platform: 'linux/amd64';
  generatorRevision: string;
  generator: HarnessFile;
  inputModel: {
    boundedArguments: true; constructorArgs: true;
    metadata: HarnessFile; generatedC: HarnessFile;
  };
};
export const HARNESS_BYTE_LIMIT = 1048576;
export const HARNESS_TOTAL_LIMIT = 16777216;
export async function textSha256(text: string) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
    b => b.toString(16).padStart(2, '0')).join('');
}
export async function harnessMatches(value: unknown, expected: {
  imageId: string; sourceSha256: string; target: string;
  crate?: string; package?: string; unwind?: number;
}): Promise<boolean> {
  if (!value || typeof value !== 'object') return false;
  const h = value as AutomaticHarness;
  if (new TextEncoder().encode(JSON.stringify(h)).length > HARNESS_BYTE_LIMIT ||
      h.schema !== 'bugsbuddy.automatic-harness/1' || !/^sha256:[a-f0-9]{64}$/.test(h.imageId) ||
      !/^[a-f0-9]{64}$/.test(h.sourceSha256) || !/^[a-f0-9]{40}$/.test(h.generatorRevision) ||
      h.imageId !== expected.imageId || h.sourceSha256 !== expected.sourceSha256 || h.target !== expected.target ||
      !h.crate || !h.package || h.platform !== 'linux/amd64' || !Number.isInteger(h.unwind) || h.unwind < 1 ||
      (expected.crate !== undefined && h.crate !== expected.crate) ||
      (expected.package !== undefined && h.package !== expected.package) ||
      (expected.unwind !== undefined && h.unwind !== expected.unwind) ||
      h.inputModel?.boundedArguments !== true || h.inputModel.constructorArgs !== true) return false;
  for (const f of [h.generator, h.inputModel.metadata, h.inputModel.generatedC]) {
    if (!f || typeof f.content !== 'string' || !f.content || await textSha256(f.content) !== f.sha256) return false;
  }
  try {
    const m = JSON.parse(h.inputModel.metadata.content);
    // This is the actual codegen metadata for exactly one selected automatic
    // target, not a target name inferred from nearby output or filenames.
    if (m.crate_name !== h.crate || m.proof_harnesses?.length !== 1 ||
        m.proof_harnesses[0].pretty_name !== h.target ||
        m.proof_harnesses[0].is_automatically_generated !== true) return false;
  } catch { return false; }
  return h.inputModel.generatedC.content.includes('kani::internal::automatic_harness');
}
