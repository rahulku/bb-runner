import { constants, openSync, writeSync, closeSync, fsyncSync } from "node:fs";
import path from "node:path";

export const VERIFICATION_LOG_LIMIT = 64 * 1024 * 1024;
export const VERIFICATION_EXCERPT_LIMIT = 128 * 1024;
export type LogOptions = {
  directory: string; maxBytes?: number; overflow?: "stop" | "truncate";
  compactKaniSelection?: boolean;
  /** Synchronous shared lease across concurrent captures. Return bytes granted. */
  reserveBytes?: (requested: number) => number;
};

/** Private, bounded disk capture. Synchronous writes apply natural backpressure
 * rather than queueing an unbounded number of asynchronous writes in memory. */
export function openLogs(options: LogOptions) {
  const limit = options.maxBytes ?? VERIFICATION_LOG_LIMIT;
  if (!Number.isSafeInteger(limit) || limit <= 0 || limit > VERIFICATION_LOG_LIMIT) throw new Error("Invalid verification log byte budget.");
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;
  const stdoutPath = path.join(options.directory, "stdout.txt");
  const stderrPath = path.join(options.directory, "stderr.txt");
  const stdout = openSync(stdoutPath, flags, 0o600);
  let stderr: number;
  try { stderr = openSync(stderrPath, flags, 0o600); }
  catch (error) { closeSync(stdout); throw error; }
  const metadata = { stdoutPath, stderrPath, limit, storedBytes: 0, stdoutBytes: 0, stderrBytes: 0, truncated: false };
  return {
    metadata,
    write(stream: "stdout" | "stderr", chunk: Buffer) {
      metadata[stream === "stdout" ? "stdoutBytes" : "stderrBytes"] += chunk.length;
      let count = Math.min(chunk.length, limit - metadata.storedBytes);
      if (options.reserveBytes) {
        const granted = options.reserveBytes(count);
        if (!Number.isSafeInteger(granted) || granted < 0 || granted > count) throw new Error("Invalid shared log allowance.");
        count = granted;
      }
      let written = 0;
      while (written < count) {
        const n = writeSync(stream === "stdout" ? stdout : stderr, chunk, written, count - written);
        if (!n) throw new Error("Verification log write made no progress.");
        written += n; metadata.storedBytes += n;
      }
      if (count < chunk.length) metadata.truncated = true;
      return !metadata.truncated;
    },
    sync() { fsyncSync(stdout); fsyncSync(stderr); },
    close() {
      try { closeSync(stdout); } finally { closeSync(stderr); }
    },
  };
}
