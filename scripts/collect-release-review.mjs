// Read-only evidence collection for the exact locally validated images.
// No builds, pulls, uploads, advisory suppressions, or release approval.
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("../", import.meta.url));
const workspace = path.resolve(root, "../..");
const out = path.resolve(process.argv[2] || path.join(workspace, "generated-artifacts/runner-release-review"));
const receipt = JSON.parse(await fs.readFile(path.join(root, "release/security-hardening/receipt.json"), "utf8"));
await fs.mkdir(out, { recursive: true });
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const evidence = {};
async function save(name, content) {
  await fs.mkdir(path.dirname(path.join(out, name)), { recursive: true });
  await fs.writeFile(path.join(out, name), content);
  evidence[name] = { sha256: digest(content), bytes: Buffer.byteLength(content) };
}
const json = value => JSON.stringify(value, null, 2) + "\n";
function docker(args) {
  return execFileSync("docker", args, { maxBuffer: 96 * 1024 * 1024, timeout: 180000 });
}
function run(image, script) {
  return docker(["run", "--rm", "--pull=never", "--network=none", "--read-only",
    "--cap-drop=ALL", "--security-opt=no-new-privileges", "--pids-limit=128",
    "--memory=1g", "--cpus=2", "--tmpfs=/tmp:rw,noexec,nosuid,size=32m",
    "--user=0:0", "--entrypoint=sh", image, "-ec", script]);
}
const images = {};
for (const tool of ["kani", "cbmc"]) {
  const image = receipt.workers[tool].candidateImageId;
  const inspect = JSON.parse(docker(["image", "inspect", image]).toString())[0];
  assert.equal(inspect.Id, image);
  assert.equal(inspect.Config.Labels["bugsbuddy.worker-source-sha256"], receipt.workers[tool].sourceSha256);
  await save(`${tool}/image.json`, json(inspect));
  const packages = run(image, "dpkg-query -W -f='${binary:Package}\\t${Version}\\t${source:Package}\\t${source:Version}\\n'").toString();
  await save(`${tool}/packages.tsv`, packages);
  const names = packages.trim().split("\n").map(line => line.split("\t")[0]);
  assert(!names.some(name => /^(linux-image|linux-modules|minizip|libminizip)/.test(name)),
    "kernel or MiniZip package appeared: the previous applicability review no longer applies");
  const headers = run(image, "dpkg-query -L linux-libc-dev").toString();
  await save(`${tool}/linux-libc-dev-files.txt`, headers);
  const headerFiles = run(image, "dpkg-query -L linux-libc-dev | while IFS= read -r f; do if [ -f \"$f\" ]; then sha256sum \"$f\"; fi; done").toString();
  assert(headerFiles.trim().split("\n").every(line => /  \/usr\/(?:include\/.*\.h|share\/doc\/)/.test(line)),
    "unexpected payload in the Linux headers package; manual review required");
  await save(`${tool}/linux-libc-dev-sha256.txt`, headerFiles);
  // Dereference Debian's shared doc symlinks, retaining full texts rather than
  // leaving dangling links in the legal sidecar.
  const noticePaths = run(image, "find -L /usr/share/doc /usr/share/common-licenses -type f \\( -iname '*copyright*' -o -iname '*license*' -o -iname '*notice*' \\) -print").toString().trim().split("\n");
  if (tool === "kani") {
    noticePaths.push("/home/kani/.kani/kani-0.68.0/license-notes.txt",
      "/opt/bugsbuddy-toolchain-inventory/kani-cli/Cargo.lock");
    const rustDocs = run(image, "find /usr/local/rustup/toolchains/*/share/doc -type f \\( -iname '*copyright*' -o -iname '*license*' -o -path '*/licenses/*' -o -iname '*notice*' \\) -print").toString().trim().split("\n");
    noticePaths.push(...rustDocs);
  } else {
    noticePaths.push(...run(image, "find -L /opt/bugsbuddy-upstream-notices -type f \\( -iname '*copyright*' -o -iname '*license*' -o -iname '*notice*' \\) -print").toString().trim().split("\n"));
  }
  assert(noticePaths.every(p => /^\/[a-zA-Z0-9_./+:-]+$/.test(p)));
  await save(`${tool}/notice-paths.txt`, noticePaths.sort().join("\n") + "\n");
  const archive = run(image, `tar -czhPf - ${noticePaths.map(p => `'${p.slice(1)}'`).join(" ")}`.replace("tar -", "cd /; tar -"));
  await save(`${tool}/installed-notices.tgz`, archive);
  const roots = tool === "kani"
    ? "/home/kani/.kani /usr/local/rustup /usr/local/cargo /opt/bugsbuddy-harness"
    : "/usr/local/bin";
  // Hash the entire copied tool payload, including libraries and source files,
  // not just executable names heuristically recognized by an OS scanner.
  const payload = run(image, `find ${roots} -type f -exec sha256sum {} +`).toString();
  await save(`${tool}/copied-payload-sha256.txt`, payload);
  const links = run(image, `find ${roots} -type l -printf '%p\\t%l\\n'`).toString();
  await save(`${tool}/copied-payload-symlinks.tsv`, links);
  await save(`${tool}/dynamic-links.txt`, run(image,
    `find ${roots} -type f -perm /111 | while IFS= read -r f; do printf '\\nFILE %s\\n' "$f"; ldd "$f" 2>&1 || true; done`));
  const versions = tool === "kani"
    ? "/usr/local/cargo/bin/rustup --version; /usr/local/rustup/toolchains/*/bin/rustc -vV; /usr/local/rustup/toolchains/*/bin/cargo -Vv; /home/kani/.kani/kani-0.68.0/bin/kani-driver --version; /home/kani/.kani/kani-0.68.0/bin/cbmc --version; /home/kani/.kani/kani-0.68.0/bin/kissat --version; gcc --version; g++ --version"
    : "cbmc --version; goto-cc --version; goto-inspect --version; goto-harness --version; gcc --version; g++ --version";
  await save(`${tool}/versions.txt`, run(image, versions));
  if (tool === "kani") {
    await save(`${tool}/zlib-symbols.txt`, run(image,
      "nm -D --defined-only /usr/lib/x86_64-linux-gnu/libz.so.1; nm --defined-only /usr/lib/x86_64-linux-gnu/libz.a"));
    await save(`${tool}/kani-license-notes.txt`, run(image, "cat /home/kani/.kani/kani-0.68.0/license-notes.txt"));
  }
  images[tool] = { imageId: image, sourceSha256: receipt.workers[tool].sourceSha256,
    installedPackages: names.length, copiedPayloadFiles: payload.trim().split("\n").length,
    noticeFiles: noticePaths.length };
}

// Resolve the actual production Node graph and preserve package metadata and
// notice texts. Do not infer runtime dependencies from development tooling.
const seen = new Map();
async function nodePackage(name, parent) {
  const require = createRequire(path.join(parent, "package.json"));
  let directory, metadata;
  // Inspect metadata without executing a dependency or requiring a CommonJS
  // entry point: ESM-only packages may not export one.
  for (const modules of require.resolve.paths(name) || []) {
    try {
      const candidate = path.join(modules, name, "package.json");
      metadata = JSON.parse(await fs.readFile(candidate, "utf8"));
      assert.equal(metadata.name, name);
      directory = await fs.realpath(path.dirname(candidate));
      break;
    } catch (error) { if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error; }
  }
  assert(directory, `no installed metadata for ${name}`);
  const id = `${metadata.name}@${metadata.version}`;
  if (seen.has(id)) return id;
  const record = { name: metadata.name, version: metadata.version, license: metadata.license ?? null,
    dependencies: [], notices: [] };
  seen.set(id, record);
  await save(`node/${id}/package.json`, await fs.readFile(path.join(directory, "package.json")));
  async function notices(dir, relative = "", depth = 0) {
    for (const file of await fs.readdir(dir, { withFileTypes: true })) {
      if (file.isFile() && /^(licen[sc]e|notice|copying|copyright)([._-]|$)/i.test(file.name)) {
        const filename = relative + file.name;
        await save(`node/${id}/${filename}`, await fs.readFile(path.join(dir, file.name)));
        record.notices.push(filename);
      } else if (file.isDirectory() && depth < 1 && file.name !== "node_modules")
        await notices(path.join(dir, file.name), relative + file.name + "/", depth + 1);
    }
  }
  await notices(directory);
  record.noticeStatus = record.notices.length ? "installed-text-collected" : "missing-installed-license-text";
  for (const child of Object.keys(metadata.dependencies || {}))
    record.dependencies.push(await nodePackage(child, directory));
  return id;
}
const wrapper = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
for (const name of Object.keys(wrapper.dependencies)) await nodePackage(name, root);
await save("node-runtime.json", json([...seen.values()].sort((a,b) => a.name.localeCompare(b.name))));
const manifest = { schema: "bugsbuddy.runner-redistribution-inventory/1",
  collectedAt: new Date().toISOString(), images, nodeRuntimePackages: seen.size,
  scope: "Exact Linux installed images and installed production Node dependency graph; no inferred static-link composition or source-offer completion.",
  publicationApproved: false, evidence };
await fs.writeFile(path.join(out, "inventory.json"), json(manifest));
console.log(json({ output: out, ...manifest, evidence: `${Object.keys(evidence).length} hashed evidence files` }));
