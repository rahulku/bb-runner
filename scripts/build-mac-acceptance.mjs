// Produces a small, private, dependency-free handoff for the owner's local Mac.
// Does not invoke Docker, publish packages, or upload anything.
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { build } from "esbuild";
import { buildCliKit } from "../../analysis-engine/cli-kit.mjs";

const runner = fileURLToPath(new URL("../", import.meta.url));
const workspace = path.resolve(runner, "../..");
const output = path.join(workspace, "generated-artifacts/mac-acceptance");
const bundle = path.join(output, "bugsbuddy-mac-checks");
await fs.rm(output, { recursive: true, force: true });
await fs.mkdir(path.join(bundle, "runner/dist"), { recursive: true });
await fs.mkdir(path.join(bundle, "cli"), { recursive: true });
await fs.writeFile(path.join(bundle, "runner/package.json"), '{"private":true,"type":"module"}\n');
const entries = ["src/index.ts", "budget.ts", "platform.ts", "runtime.ts", "prepare-rust.ts",
  "kani-runner.ts", "cbmc-runner.ts", "worker-config.ts"];
await build({
  entryPoints: Object.fromEntries(entries.map(name => [name === "src/index.ts" ? "index" : name.slice(0, -3), path.join(runner, name)])),
  outdir: path.join(bundle, "runner/dist"), bundle: true, splitting: true,
  platform: "node", format: "esm", target: "node22",
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
});
for (const directory of ["kani-worker", "cbmc-worker", "tests/fixtures"])
  await fs.cp(path.join(runner, directory), path.join(bundle, "runner", directory), { recursive: true });
for (const tool of ["kani", "cbmc"])
  await fs.cp(path.join(runner, `${tool}-worker`), path.join(bundle, "runner/dist", `${tool}-worker`), { recursive: true });
for (const filename of ["tests/library.test.mjs", "tests/local-images.test.mjs",
  "tests/local-compatibility.mjs", "tests/container.acceptance.mjs", "scripts/test-container.mjs",
  "release/image-release.json", "kani-runner.ts", "cbmc-runner.ts"]) {
  const destination = path.join(bundle, "runner", filename);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.copyFile(path.join(runner, filename), destination);
}
await fs.copyFile(path.join(runner, "scripts/run-mac-acceptance.mjs"), path.join(bundle, "run-mac-checks.mjs"));
await fs.copyFile(path.join(runner, "scripts/mac-docker-audit.mjs"), path.join(bundle, "mac-docker-audit.mjs"));
await fs.copyFile(path.join(runner, "release/mac-acceptance/README.md"), path.join(bundle, "README.md"));
const cli = await buildCliKit(path.join(output, "cli"));
await fs.copyFile(cli.archive, path.join(bundle, path.basename(cli.archive)));
const files = {};
async function hashes(directory, prefix = "") {
  for (const entry of (await fs.readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) await hashes(path.join(directory, entry.name), `${name}/`);
    else files[name] = createHash("sha256").update(await fs.readFile(path.join(directory, entry.name))).digest("hex");
  }
}
await hashes(bundle);
const manifest = {
  schema: "bugsbuddy.private-mac-check-bundle/1",
  sourceRevision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: workspace, encoding: "utf8" }).trim(),
  note: "Private owner acceptance snapshot including uncommitted changes; not a published or independently approved release.",
  cliArchive: path.basename(cli.archive), cliArchiveSha256: cli.sha256,
  sourceFingerprint: createHash("sha256").update(JSON.stringify(files)).digest("hex"), files,
};
await fs.writeFile(path.join(bundle, "bundle-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
// Allow a fresh handoff without replacing the archive tied to historical receipts.
const archive = process.argv[2] ? path.resolve(workspace, process.argv[2])
  : path.join(runner, "release/mac-acceptance/bugsbuddy-mac-checks.zip");
await fs.mkdir(path.dirname(archive), { recursive: true });
await fs.rm(archive, { force: true });
execFileSync("zip", ["-qr", archive, "bugsbuddy-mac-checks"], { cwd: output });
console.log(JSON.stringify({ archive: path.relative(workspace, archive),
  bytes: (await fs.stat(archive)).size, sha256: createHash("sha256").update(await fs.readFile(archive)).digest("hex"),
  sourceFingerprint: manifest.sourceFingerprint }, null, 2));
