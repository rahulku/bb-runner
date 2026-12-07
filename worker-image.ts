import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** Pin the invocation to the locally resolved image ID, not a tag that could
 * move between recording provenance and starting the worker. No pull/network. */
export async function resolveWorkerImage(runtime: string, reference: string) {
  try {
    const { stdout } = await execFileAsync(runtime, ["image", "inspect", reference, "--format", "{{.Id}}"], { timeout: 5_000, maxBuffer: 4096 });
    const id = stdout.trim();
    if (/^sha256:[a-f0-9]{64}$/.test(id)) return { invocation: id, recorded: `${reference} · ${id}`, pinned: true };
  } catch { /* Runtime absence is classified by the actual execution path. */ }
  return { invocation: reference, recorded: reference, pinned: false };
}
