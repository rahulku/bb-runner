/** A fetched repository can fail preparation without being unavailable. */
export class PreparationError extends Error {
  constructor(
    message: string,
    readonly outcome: "compile_error" | "toolchain_error" | "timeout",
    readonly stdout = "",
    readonly stderr = "",
    public executionCommand?: string,
  ) { super(message); this.name = "PreparationError"; }
}

export function dependencyPreparationError(error: {
  killed?: boolean; stdout?: string; stderr?: string; message?: string;
}) {
  // Preserve the beginning (root diagnostic), not just a backtrace tail.
  const stdout = (error.stdout ?? "").slice(0, 64 * 1024);
  const stderr = (error.stderr || error.message || "").slice(0, 64 * 1024);
  const diagnostic = stderr.split("\n").find(line => /^(?:error:|error\[|fatal:)/i.test(line.trim()))?.trim()
    ?? stderr.split("\n").find(line => line.trim())?.trim()
    ?? "No preparation diagnostic was returned.";
  const toolchain = /rustup|toolchain|rustc-dev|rust-src|read-only file system/i.test(stderr);
  return new PreparationError(
    error.killed ? "Dependency preparation exceeded the 5-minute limit. No verification ran."
      : `${toolchain ? "The repository's Rust toolchain could not be prepared in the restricted worker." : "Rust dependency preparation failed."} ${diagnostic.slice(0, 400)} No verification ran.`,
    error.killed ? "timeout" : toolchain ? "toolchain_error" : "compile_error",
    stdout, stderr,
  );
}
