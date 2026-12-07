import { StringDecoder } from "node:string_decoder";
import type { OutputObserver } from "./runtime";

export type PreparationProgress = (message: string) => void;
const PHASES = [
  "starting isolated dependency preparation",
  "copying source into isolated workspace",
  "resolving/downloading dependencies; no compilation",
  "vendoring dependencies; no compilation",
  "validating and saving prepared dependencies",
] as const;

/** Only fixed labels reach the terminal, never repository/Cargo output or URLs. */
export function preparationProgress(emit?: PreparationProgress, intervalMs = 5000) {
  const started = Date.now();
  let phase = 0, updates = 0, closed = false;
  const write = (label: string) => {
    if (!emit) return;
    try { emit(`Rust preparation: ${label} (${Math.floor((Date.now() - started) / 1000)}s elapsed).`); }
    catch { /* A broken progress consumer must not change execution. */ }
  };
  const advance = (next: number) => {
    if (closed || next <= phase) return;
    phase = next;
    write(PHASES[phase]);
  };
  write(PHASES[phase]);
  // At most 36 wait messages plus five phases and one terminal message.
  const timer = emit ? setInterval(() => {
    if (++updates <= 36) write(`still ${PHASES[phase]}`);
  }, intervalMs) : undefined;
  timer?.unref();
  const decoder = new StringDecoder("utf8");
  let line = "", oversized = false;
  const parse = () => {
    if (!oversized) {
      if (line === "BugsBuddy preparation: copying source into isolated workspace") advance(1);
      else if (line === "BugsBuddy preparation: resolving and downloading dependencies; no compilation") advance(2);
      else if (/^\s*Vendoring\s/.test(line)) advance(3);
    }
    line = ""; oversized = false;
  };
  const observe: OutputObserver = (stream, chunk) => {
    if (closed || stream !== "stderr") return;
    // Bound partial-line memory even for hostile or newline-free output.
    for (const char of decoder.write(chunk)) {
      if (char === "\n" || char === "\r") parse();
      else if (!oversized) {
        if (line.length < 512) line += char;
        else { line = ""; oversized = true; }
      }
    }
  };
  return {
    observe,
    saving: () => advance(4),
    finish(success: boolean) {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      write(success
        ? "dependencies prepared; verification has not run yet"
        : "blocked; no verification ran");
    },
  };
}
