// Supplement crate archives lacking notice files from their pinned VCS source.
// No SPDX identifier is substituted for actual license text.
import { promises as fs } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { parse } from "smol-toml";
import assert from "node:assert/strict";

const out = path.resolve(process.argv[2] || "generated-artifacts/runner-release-review");
const inventory = JSON.parse(await fs.readFile(path.join(out, "cargo-notices.json"), "utf8"));
const queue = inventory.packages.filter(p => !p.notices.length);
const sources = [], unresolved = [];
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
      const metadata = parse(execFileSync("tar", ["-xOzf", archive, `${id}/Cargo.toml`], { encoding: "utf8" })).package;
      const vcs = JSON.parse(execFileSync("tar", ["-xOzf", archive, `${id}/.cargo_vcs_info.json`], { encoding: "utf8" }));
      const match = metadata.repository?.match(/^https:\/\/github\.com\/([^/]+\/[^/#]+?)(?:\.git)?\/?$/);
      assert(match && /^[a-f0-9]{40}$/.test(vcs.git.sha1), "no pinned GitHub source identity");
      const prefixes = [...new Set(["", (vcs.path_in_vcs || "").replace(/\/?$/, "/")])];
      const candidates = ["LICENSE", "LICENSE-MIT", "LICENSE-APACHE", "LICENSE.txt", "LICENSE.md",
        "COPYING", "COPYING.MIT", "COPYING.BSD", "COPYING.Apache-2.0", "LICENSE-BSD"];
      let count = 0;
      for (const prefix of prefixes) {
        for (const file of candidates) {
          const url = `https://raw.githubusercontent.com/${match[1]}/${vcs.git.sha1}/${prefix}${file}`;
          const bytes = await get(url);
          if (!bytes) continue;
          // Reject a README/link standing in for a complete license.
          if (bytes.length < 500 || !/permission|redistribution|terms and conditions/i.test(bytes.toString())) continue;
          const relative = `cargo-upstream-notices/${id}/${prefix}${file}`;
          await fs.mkdir(path.dirname(path.join(out, relative)), { recursive: true });
          await fs.writeFile(path.join(out, relative), bytes);
          sources.push({ package: id, url, file: relative,
            sha256: createHash("sha256").update(bytes).digest("hex"),
            sourceCommit: vcs.git.sha1, sourceRepository: metadata.repository });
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
