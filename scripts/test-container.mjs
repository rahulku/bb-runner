// Explicit opt-in only. Default library tests never invoke Docker.
import { spawnSync } from "node:child_process";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2).filter(a => a !== "--");
if (args.length !== 1 || !/^sha256:[a-f0-9]{64}$/.test(args[0])) {
  process.stderr.write("Usage: pnpm test:container <sha256:installed-local-image-id>\nNo image will be pulled or built by this command.\n");
  process.exitCode = 2;
} else {
  await mkdir(path.join(root, "generated-artifacts"), { recursive: true });
  // A failed import or launch must never leave a previous run's evidence behind.
  for (const file of ["container-acceptance.tap", "container-evidence.json"])
    await rm(path.join(root, "generated-artifacts", file), { force: true });
  const result = spawnSync(process.execPath, ["--test", "--test-reporter=tap",
    path.join(root, "tests/container.acceptance.mjs")], {
    cwd: root, encoding: "utf8", timeout: 1800000, maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, BUGSBUDDY_RUNNER_ACCEPTANCE_IMAGE: args[0] },
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}${result.error ? String(result.error) : ""}`;
  await writeFile(path.join(root, "generated-artifacts/container-acceptance.tap"), output);
  process.stdout.write(output);
  process.exitCode = result.error ? 2 : result.status ?? 2;
}
