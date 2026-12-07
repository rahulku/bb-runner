// Supplement crate archives lacking notice files from their pinned VCS source.
// No SPDX identifier is substituted for actual license text.
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { parse } from "smol-toml";
import assert from "node:assert/strict";
import { pinnedNoticeSource } from "./notice-source.mjs";

const out = path.resolve(process.argv[2] || "generated-artifacts/runner-release-review");
const inventory = JSON.parse(await fs.readFile(path.join(out, "cargo-notices.json"), "utf8"));
const bindings = JSON.parse(await fs.readFile(
  fileURLToPath(new URL("../release/notice-source-bindings.json", import.meta.url)), "utf8")).bindings;
const sources = [], unresolved = [];
const missing = inventory.packages.filter(p => !p.notices.length);
try {
  const previous = JSON.parse(await fs.readFile(path.join(out, "cargo-upstream-notices.json"), "utf8"));
  for (const source of previous.sources) {
    if (!missing.some(p => `${p.name}-${p.version}` === source.package)) continue;
    assert(!path.isAbsolute(source.file) && !source.file.split("/").includes(".."));
    const bytes = await fs.readFile(path.join(out, source.file));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), source.sha256,
      "cached notice digest mismatch");
    sources.push(source);
  }
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const alreadyRetained = new Set(sources.map(source => source.package));
const queue = missing.filter(p => !alreadyRetained.has(`${p.name}-${p.version}`));
const cache = new Map();
async function get(url) {
  if (!cache.has(url)) cache.set(url, (async () => {
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) return null;
    return Buffer.from(await response.arrayBuffer());
  })().catch(() => null));
  return cache.get(url);
}
await Promise.all(Array.from({ length: 6 }, async () => {
  while (queue.length) {
    const pkg = queue.shift(), id = `${pkg.name}-${pkg.version}`;
    try {
      const archive = path.join(out, pkg.sourceArchive);
      const archiveBytes = await fs.readFile(archive);
      assert.equal(createHash("sha256").update(archiveBytes).digest("hex"), pkg.checksum);
      const metadata = parse(execFileSync("tar", ["-xOzf", archive, `${id}/Cargo.toml`], { encoding: "utf8" })).package;
      const members = execFileSync("tar", ["-tzf", archive], { encoding: "utf8",
        maxBuffer: 4 * 1024 * 1024 }).trim().split("\n");
      let vcs, comparison;
      if (members.includes(`${id}/.cargo_vcs_info.json`)) {
        vcs = JSON.parse(execFileSync("tar", ["-xOzf", archive, `${id}/.cargo_vcs_info.json`], { encoding: "utf8" }));
      } else {
        const binding = bindings[id];
        assert(binding, "no pinned VCS metadata or independently verified source binding");
        const pinned = pinnedNoticeSource(binding.repository, binding.commit, binding.path);
        assert.equal(pinnedNoticeSource(metadata.repository, binding.commit).repository, pinned.repository);
        const repo = pinned.repository.slice("https://github.com/".length);
        const treeBytes = await get(`https://api.github.com/repos/${repo}/git/trees/${binding.commit}?recursive=1`);
        assert(treeBytes, "pinned source tree unavailable");
        const tree = JSON.parse(treeBytes);
        assert(!tree.truncated && Array.isArray(tree.tree), "incomplete pinned source tree");
        const files = new Map(tree.tree.filter(entry => entry.type === "blob").map(entry => [entry.path, entry.sha]));
        const compared = [];
        for (const member of members.filter(m => !m.endsWith("/") && m !== `${id}/Cargo.toml`)) {
          assert(member.startsWith(id + "/") && !member.split("/").includes(".."));
          const relative = member.slice(id.length + 1);
          const target = relative === "Cargo.toml.orig" ? "Cargo.toml" : relative;
          const upstreamPath = binding.path ? `${binding.path}/${target}` : target;
          const bytes = execFileSync("tar", ["-xOzf", archive, member], { maxBuffer: 32 * 1024 * 1024 });
          const gitHash = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
          assert.equal(gitHash, files.get(upstreamPath), `pinned source mismatch: ${relative}`);
          compared.push({ packagedFile: relative, upstreamFile: upstreamPath,
            sha256: createHash("sha256").update(bytes).digest("hex"), gitBlob: gitHash });
        }
        assert(compared.length > 0, "empty source comparison");
        vcs = { git: { sha1: binding.commit }, path_in_vcs: binding.path };
        comparison = { method: binding.method, files: compared };
      }
      const pinned = pinnedNoticeSource(metadata.repository, vcs.git.sha1, vcs.path_in_vcs || "");
      const prefixes = pinned.prefixes;
      const candidates = ["LICENSE", "LICENSE-MIT", "LICENSE-APACHE", "LICENSE.txt", "LICENSE.md",
        "COPYING", "COPYING.MIT", "COPYING.BSD", "COPYING.Apache-2.0", "LICENSE-BSD",
        "LICENSES/MIT.txt", "LICENSES/Apache-2.0.txt", "AUTHORS"];
      let count = 0;
      for (const prefix of prefixes) {
        for (const file of candidates) {
          const url = `${pinned.base}${prefix}${file}`;
          const bytes = await get(url);
          if (!bytes) continue;
          // Reject a README/link standing in for a complete license.
          if (bytes.length < 500 || !/permission|redistribution|terms and conditions/i.test(bytes.toString())) continue;
          const relative = `cargo-upstream-notices/${id}/${prefix}${file}`;
          await fs.mkdir(path.dirname(path.join(out, relative)), { recursive: true });
          await fs.writeFile(path.join(out, relative), bytes);
          sources.push({ package: id, url, file: relative,
            sha256: createHash("sha256").update(bytes).digest("hex"),
            sourceCommit: vcs.git.sha1, sourceRepository: metadata.repository,
            ...(comparison ? { sourceComparison: comparison } : {}) });
          count++;
        }
      }
      if (!count) unresolved.push({ package: id, reason: "No full pinned upstream license text retrieved" });
    } catch (error) { unresolved.push({ package: id, reason: error.message }); }
  }
}));
sources.sort((a,b) => a.file.localeCompare(b.file));
await fs.writeFile(path.join(out, "cargo-upstream-notices.json"), JSON.stringify({
  schema: "bugsbuddy.supplemental-cargo-notices/1", sources, unresolved,
  scope: "Only crate archives without shipped notice texts; upstream commit identities came from checksum-verified .cargo_vcs_info.json."
}, null, 2) + "\n");
console.log(JSON.stringify({ supplementedPackages: new Set(sources.map(s => s.package)).size, noticeTexts: sources.length, unresolved }));
