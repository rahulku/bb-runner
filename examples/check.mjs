import { realpath, stat } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createRunner, RUNNER_PROTOCOL } from "../dist/index.js";

export async function check(sourcePath, imageId) {
  if (!/^sha256:[a-f0-9]{64}$/.test(imageId ?? ""))
    throw new Error("Provide the installed immutable image ID, not a mutable tag.");
  const source = await realpath(sourcePath);
  if (!(await stat(source)).isDirectory()) throw new Error("Source must be a directory.");
  // The caller explicitly grants one existing immutable source snapshot. Do not
  // accept arbitrary paths or image choices from an untrusted remote request.
  const runner = createRunner({
    resolveSource: async handle => {
      if (handle !== "local-snapshot") throw new Error("Unknown source handle.");
      return source;
    },
  });
  return runner.execute({
    protocol: RUNNER_PROTOCOL, id: "local-check", source: "local-snapshot",
    operation: "verify", tool: "kani", expectedImageId: imageId,
    remainingMs: 300000, allowNetwork: false,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [source, imageId, ...rest] = process.argv.slice(2);
  if (!source || !imageId || rest.length) {
    process.stderr.write("Usage: node examples/check.mjs <source-directory> <sha256:local-image-id>\n");
    process.exitCode = 2;
  } else {
    try {
      const result = await check(source, imageId);
      process.stdout.write(JSON.stringify(result, null, 2) + "\n");
      process.exitCode = result.checks?.some(c => c.status === "failed") ? 1
        : result.termination === "completed" ? 0 : 2;
    } catch (error) {
      process.stderr.write(String(error.message ?? error) + "\n");
      process.exitCode = 2;
    }
  }
}
