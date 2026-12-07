// Explicit operator action only. Never imported by verification or server startup.
import { doctor, inspectWorker, setupWorker, workerSourceHash } from "../dist/platform.js";
import { isPinnedRegistryImage } from "../dist/worker-config.js";

const args = process.argv.slice(2).filter(arg => arg !== "--");
const check = args[0] === "--check";
if (check) args.shift();
const ifNeeded = args[0] === "--if-needed";
if (ifNeeded) args.shift();
const tools = args.length ? args : ["kani", "cbmc"];
if (tools.some(tool => !["kani", "cbmc"].includes(tool)) || new Set(tools).size !== tools.length) {
  process.stderr.write("Usage: pnpm runner:setup [--check | --if-needed] [kani] [cbmc]\n");
  process.exitCode = 2;
} else {
  try {
    for (const tool of tools) {
      if (!check) {
        const previous = await inspectWorker(tool);
        // A pinned override is operator-owned: check it, never replace it.
        const pinned = /^sha256:|@/.test(previous.tag);
        const unchanged = ifNeeded && previous.available &&
          (pinned || previous.sourceSha256 === await workerSourceHash(tool));
        const imageId = unchanged ? previous.imageId
          : await setupWorker(tool, message => process.stderr.write(`${message}\n`));
        process.stdout.write(`${JSON.stringify({
          tool, mode: isPinnedRegistryImage(previous.tag) ? "registry-pull" : "local-build", tag: previous.tag, imageId,
          previousImageId: previous.imageId,
          rollback: previous.imageId ? `Use the previous image ID as the ${tool === "kani" ? "KANI" : "CBMC"}_WORKER_IMAGE override.` : "No previous image at this reference.",
        })}\n`);
      }
      const readiness = await doctor(tool);
      process.stdout.write(`${JSON.stringify(readiness)}\n`);
      if (!readiness.verificationReady) process.exitCode = 2;
    }
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : "Local worker setup failed."}\n`);
    process.exitCode = 2;
  }
}
