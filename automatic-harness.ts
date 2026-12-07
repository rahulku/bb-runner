import { constants, promises as fs } from "node:fs";
import { analysisRemainingMs } from "./analysis-budget";
import path from "node:path";
import { createHash } from "node:crypto";
import { harnessMatches, HARNESS_BYTE_LIMIT, HARNESS_TOTAL_LIMIT, type AutomaticHarness } from "./harness";
import type { Capture } from "./runtime";
const digest = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");

export type HarnessReceipt = {
  status: "retained" | "unavailable"; reason: string; sha256?: string; bytes?: number;
};
// Only fixed engine paths and metadata-owned artifacts; no shell interpolation
// of a function name. Files are never copied from an earlier target invocation.
export const READ_AUTOMATIC_HARNESS = `set -eu
cd /workspace
test -f /opt/bugsbuddy-harness/automatic.rs
test -f /opt/bugsbuddy-harness/revision
find /workspace/.cargo-target -type f -name '*.kani-metadata.json' -print | while IFS= read -r file; do
 if jq -e --arg target "$BB_TARGET" '(.proof_harnesses | length) == 1 and .proof_harnesses[0].pretty_name == $target and .proof_harnesses[0].is_automatically_generated == true' "$file" >/dev/null; then
  goto=$(jq -r '.proof_harnesses[0].goto_file' "$file")
  case "$goto" in /workspace/.cargo-target/*.symtab.out)
   if [ -f "\${goto%.symtab.out}.demangled.c" ]; then printf '%s\\n' "$file"; fi ;;
  esac
 fi
done > /tmp/bugsbuddy-harness-paths
test "$(wc -l < /tmp/bugsbuddy-harness-paths)" -eq 1
metadata=$(cat /tmp/bugsbuddy-harness-paths)
goto=$(jq -r '.proof_harnesses[0].goto_file' "$metadata")
case "$goto" in /workspace/.cargo-target/*.symtab.out) ;; *) exit 1 ;; esac
model="\${goto%.symtab.out}.demangled.c"
test -f "$model"
test "$(wc -c < "$model")" -le 786432
jq -n --rawfile generator /opt/bugsbuddy-harness/automatic.rs --rawfile revision /opt/bugsbuddy-harness/revision --rawfile metadata "$metadata" --rawfile model "$model" '{generator:$generator, revision:($revision|rtrimstr("\\n")), metadata:$metadata, model:$model}'
`;
export const CLEAR_AUTOMATIC_HARNESS = `find /workspace/.cargo-target -type f -name '*.demangled.c' -delete`;
export const harnessPath = (directory: string, index: number) => path.join(directory, "harnesses", `target-${index + 1}.json`);

export async function collectAutomaticHarness(options: {
  directory: string; index: number; container: string; target: string;
  imageId: string; sourceSha256: string; crate: string; package: string; unwind: number;
  remainingBytes: number; run: (...args: Parameters<typeof import("./runtime").capture>) => Promise<Capture>;
}): Promise<HarnessReceipt> {
  const unavailable = (reason: string): HarnessReceipt => ({ status: "unavailable", reason });
  if (options.remainingBytes < HARNESS_BYTE_LIMIT) return unavailable("Private harness retention allowance exhausted; native verdict unchanged.");
  const target = harnessPath(options.directory, options.index);
  let created = false;
  try {
    const result = await options.run(["exec", "-e", `BB_TARGET=${options.target}`, options.container,
      "/bin/sh", "-eu", "-c", READ_AUTOMATIC_HARNESS], analysisRemainingMs(), options.container);
    if (result.code !== 0 || result.outputLimit || result.timedOut || result.interrupted || result.signal) {
      return unavailable("Exact engine generator or selected input model was not captured; evidence remains partial.");
    }
    const raw = JSON.parse(result.stdout);
    const file = (content: string) => ({ content, sha256: digest(content) });
    const h: AutomaticHarness = {
      schema: "bugsbuddy.automatic-harness/1", imageId: options.imageId,
      sourceSha256: options.sourceSha256, target: options.target, crate: options.crate, package: options.package,
      unwind: options.unwind, platform: "linux/amd64", generatorRevision: raw.revision,
      generator: file(raw.generator),
      inputModel: { boundedArguments: true, constructorArgs: true, metadata: file(raw.metadata), generatedC: file(raw.model) },
    };
    if (!await harnessMatches(h, options)) return unavailable("Generated harness identity or byte budget did not match; evidence remains partial.");
    const bytes = Buffer.from(JSON.stringify(h));
    const directory = path.join(options.directory, "harnesses");
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const stat = await fs.lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Unsafe harness directory.");
    const handle = await fs.open(target, "wx", 0o600);
    created = true;
    try { await handle.writeFile(bytes); await handle.sync(); }
    finally { await handle.close(); }
    return { status: "retained", reason: "Exact engine generator and instantiated C-like model retained locally; not approved caller assumptions.",
      sha256: digest(bytes), bytes: bytes.length };
  } catch {
    // Never leave uncharged partial source files behind. Do not remove a file
    // we did not create (for example an already-retained receipt).
    if (created) {
      try { await fs.rm(target); }
      catch { return { status: "unavailable", bytes: HARNESS_BYTE_LIMIT,
        reason: "Partial harness write could not be removed; full allocation charged. Native verdict unchanged." }; }
    }
    return unavailable("Exact automatic harness unavailable; no proof body was reconstructed. Native verdict unchanged.");
  }
}

export async function inspectAutomaticHarness(directory: string, index: number, receipt: HarnessReceipt | undefined,
  expected: Parameters<typeof harnessMatches>[1]) {
  const file = harnessPath(directory, index);
  const partial = (availability: string) => ({ availability, path: file, evidence: null,
    warning: "Partial harness evidence: exact body/model unavailable. Observed call events cannot replace it." });
  if (!receipt || receipt.status !== "retained") return partial(receipt ? "unavailable" : "not_recorded");
  try {
    const parent = await fs.lstat(path.dirname(file));
    if (!parent.isDirectory() || parent.isSymbolicLink()) return partial("changed_or_unsafe");
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let bytes: Buffer;
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > HARNESS_BYTE_LIMIT || stat.size !== receipt.bytes) return partial("changed_or_unsafe");
      bytes = await handle.readFile();
    } finally { await handle.close(); }
    if (digest(bytes) !== receipt.sha256) return partial("changed_or_unsafe");
    const evidence = JSON.parse(bytes.toString("utf8")) as AutomaticHarness;
    if (!await harnessMatches(evidence, expected)) return partial("changed_or_unsafe");
    return { availability: "retained", path: file, evidence,
      warning: "Exact generated C-like input model, not handwritten Rust or proof of legitimate caller reachability. Private source: no upload or AI-processing consent implied." };
  } catch (error) { return partial((error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "changed_or_unsafe"); }
}
export { HARNESS_TOTAL_LIMIT };
