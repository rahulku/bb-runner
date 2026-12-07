import { build } from "esbuild";
import { readdir, mkdir, cp, readFile, writeFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import path from "node:path";
const root = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
// Never ship obsolete hashed chunks or declaration caches from an older build.
await rm(path.join(root, "dist"), { recursive: true, force: true });
execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "--build",
  path.join(root, "tsconfig.standalone.json")], { cwd: root, stdio: "inherit" });
// NodeNext consumers need explicit runtime extensions even though the source
// project uses bundler resolution. Change generated declarations, not the
// source imports used by BugsBuddy's existing build.
async function declarations(directory) {
  for (const file of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, file.name);
    if (file.isDirectory()) await declarations(full);
    else if (file.name.endsWith(".tsbuildinfo")) await rm(full);
    else if (file.name.endsWith(".d.ts")) {
      const original = await readFile(full, "utf8");
      const updated = original.replace(/((?:from\s*|import\(\s*)["'])(\.[^"']+)(["'])/g,
        (all, prefix, specifier, suffix) => /\.[a-z]+$/i.test(specifier)
          ? all : `${prefix}${specifier}.js${suffix}`);
      if (updated !== original) await writeFile(full, updated);
    }
  }
}
await declarations(path.join(root, "dist/types"));
await mkdir(path.join(root, "dist"), { recursive: true });
const files = (await readdir(root)).filter(f => f.endsWith(".ts"));
await build({
  entryPoints: { index: path.join(root, "src/index.ts"), ...Object.fromEntries(files.map(f => [f.slice(0, -3), path.join(root, f)])) },
  outdir: path.join(root, "dist"), bundle: true, splitting: true, platform: "node", format: "esm", target: "node22",
  packages: "external", sourcemap: true,
});
for (const tool of ["kani", "cbmc"]) await cp(path.join(root, `${tool}-worker`), path.join(root, "dist", `${tool}-worker`), { recursive: true });
