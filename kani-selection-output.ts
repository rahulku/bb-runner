import { StringDecoder } from "node:string_decoder";

export const SELECTION_SUMMARY_PREFIX = "BUGSBUDDY_KANI_SELECTION_SUMMARY ";
const MAX_LINE = 128 * 1024;
const border = (line: string) => /^(?:\+[+=-]+\+|\|[-+]+\|)$/.test(line);
const cells = (line: string) => line.startsWith("|") && line.endsWith("|")
  ? line.slice(1, -1).split("|").map(s => s.trim()) : [];

/** Compact only the pinned engine's skipped-function table. Never filter
 * stderr, native properties, harness boundaries, verdicts or unknown rows.
 * Bounded, streaming and UTF-8 safe; no whole-output buffering. */
export function compactKaniSelectionOutput(emit: (chunk: Buffer) => void) {
  const decoder = new StringDecoder("utf8");
  let pending = "", pendingBorder = "", inTable = false, longLine = false, rows = 0, filtered = 0, skipped = 0;
  let examples: { name: string; reason: string }[] = [];
  const write = (text: string) => { if (text) emit(Buffer.from(text)); };
  const summary = () => {
    if (rows) write(SELECTION_SUMMARY_PREFIX + JSON.stringify({ filtered, skipped, examples }) + "\n");
    rows = 0; filtered = 0; skipped = 0; examples = [];
  };
  const line = (original: string) => {
    const text = original.replace(/\r?\n$/, "");
    const fields = cells(text);
    if (!inTable && fields.length === 3 && fields[0] === "Crate" &&
        fields[1] === "Skipped Function" && fields[2] === "Reason for Skipping") {
      pendingBorder = ""; inTable = true; return;
    }
    if (inTable) {
      if (border(text)) {
        if (rows && text.startsWith("+") && !text.includes("=")) { summary(); inTable = false; }
        return;
      }
      if (fields.length === 3 && fields[0] && fields[1]) {
        const reason = fields[2];
        if (reason === "Did not match provided filters" ||
            reason.startsWith("Missing Arbitrary implementation for argument(s) ") ||
            reason.startsWith("Generic Function: ")) {
          rows++;
          if (reason === "Did not match provided filters") filtered++;
          else {
            skipped++;
            if (examples.length < 8) examples.push({ name: fields[1].slice(0, 300), reason: reason.slice(0, 500) });
          }
          return;
        }
        // Unknown reasons can contain real errors. Keep the original row.
        write(original); return;
      }
      summary(); inTable = false;
    }
    if (pendingBorder) { write(pendingBorder); pendingBorder = ""; }
    if (border(text)) pendingBorder = original;
    else write(original);
  };
  const drain = () => {
    let newline: number;
    while ((newline = pending.indexOf("\n")) >= 0) {
      const next = pending.slice(0, newline + 1); pending = pending.slice(newline + 1);
      if (longLine) { write(next); longLine = false; } else line(next);
    }
    if (pending.length > MAX_LINE) {
      // Oversized/unrecognized output is retained, not silently hidden.
      summary(); inTable = false;
      if (pendingBorder) { write(pendingBorder); pendingBorder = ""; }
      write(pending); pending = ""; longLine = true;
    }
  };
  return {
    write(chunk: Buffer) { pending += decoder.write(chunk); drain(); },
    finish() {
      pending += decoder.end(); drain();
      if (pending) { if (longLine) write(pending); else line(pending); pending = ""; }
      summary();
      if (pendingBorder) { write(pendingBorder); pendingBorder = ""; }
    },
  };
}
