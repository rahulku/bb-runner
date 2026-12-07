// Preserve exact registry sources and license texts from conservative lockfile
// inventories. A lockfile is an upper bound, not proof of static-link contents.
import { promises as fs } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { parse } from "smol-toml";
import assert from "node:assert/strict";

const out = path.resolve(process.argv[2] || "generated-artifacts/runner-release-review");
const lockfiles = [
  ["kani-cli", execFileSync("tar", ["-xOzf", path.join(out, "kani/installed-notices.tgz"),
    "opt/bugsbuddy-toolchain-inventory/kani-cli/Cargo.lock"], { encoding: "utf8" })],
  ["kani-release-source", await fs.readFile(path.join(out, "upstream/kani/Cargo.lock"), "utf8")],
  ["rustup-source", await fs.readFile(path.join(out, "upstream/rustup/Cargo.lock"), "utf8")],
];
const registry = new Map(), nonRegistry = [];
for (const [label, text] of lockfiles) {
  for (const pkg of parse(text).package) {
    if (!pkg.source) continue; // workspace code is covered by its upstream source license
    if (!pkg.source.startsWith("registry+")) {
      nonRegistry.push({ lockfile: label, name: pkg.name, version: pkg.version, source: pkg.source,
        status: "source-and-license-review-required" });
      continue;
    }
    assert.equal(pkg.source, "registry+https://github.com/rust-lang/crates.io-index");
    assert(/^[a-zA-Z0-9_-]+$/.test(pkg.name) && /^[a-zA-Z0-9_.+-]+$/.test(pkg.version));
    assert(/^[a-f0-9]{64}$/.test(pkg.checksum));
    const id = `${pkg.name}-${pkg.version}`;
    const record = registry.get(id);
    if (record) {
      assert.equal(record.checksum, pkg.checksum);
      record.lockfiles.push(label);
    } else registry.set(id, { name: pkg.name, version: pkg.version, checksum: pkg.checksum, lockfiles: [label] });
  }
}
const queue = [...registry.entries()], results = [], failures = [];
await fs.mkdir(path.join(out, "cargo-sources"), { recursive: true });
await Promise.all(Array.from({ length: 6 }, async () => {
  while (queue.length) {
    const [id, pkg] = queue.shift();
    try {
      const destination = path.join(out, "cargo-sources", `${id}.crate`);
      let bytes;
      try { bytes = await fs.readFile(destination); } catch (error) {
        if (error.code !== "ENOENT") throw error;
        const response = await fetch(`https://static.crates.io/crates/${pkg.name}/${id}.crate`,
          { signal: AbortSignal.timeout(60000) });
        assert(response.ok, `HTTP ${response.status}`);
        bytes = Buffer.from(await response.arrayBuffer());
        assert(bytes.length < 32 * 1024 * 1024, "crate unexpectedly large");
      }
      assert.equal(createHash("sha256").update(bytes).digest("hex"), pkg.checksum, "registry checksum mismatch");
      await fs.writeFile(destination, bytes);
      const listing = execFileSync("tar", ["-tzf", "-"], { input: bytes, encoding: "utf8",
        maxBuffer: 4 * 1024 * 1024 }).trim().split("\n");
      assert(listing.every(file => file.startsWith(id + "/") && !file.split("/").includes("..")),
        "unsafe crate member name");
      const metadata = parse(execFileSync("tar", ["-xOzf", "-", `${id}/Cargo.toml`],
        { input: bytes, encoding: "utf8", maxBuffer: 1024 * 1024 })).package;
      const licensePath = metadata["license-file"];
      const notices = listing.filter(file => !file.endsWith("/") &&
        (/(?:^|\/)(?:licen[sc]e|copying|copyright|notice)(?:[./_-]|$)/i.test(file) ||
         (licensePath && file === `${id}/${licensePath}`)));
      const collected = [];
      for (const file of notices) {
        const text = execFileSync("tar", ["-xOzf", "-", file], { input: bytes, maxBuffer: 8 * 1024 * 1024 });
        const relative = file.slice(id.length + 1);
        await fs.mkdir(path.dirname(path.join(out, "cargo-notices", id, relative)), { recursive: true });
        await fs.writeFile(path.join(out, "cargo-notices", id, relative), text);
        collected.push({ path: relative, sha256: createHash("sha256").update(text).digest("hex") });
      }
      results.push({ ...pkg, license: metadata.license ?? null, notices: collected,
        status: collected.length ? "notice-texts-collected" : "missing-notice-text",
        sourceArchive: `cargo-sources/${id}.crate` });
    } catch (error) {
      failures.push({ ...pkg, error: error.message });
    }
  }
}));
results.sort((a,b) => `${a.name}-${a.version}`.localeCompare(`${b.name}-${b.version}`));
await fs.writeFile(path.join(out, "cargo-notices.json"), JSON.stringify({
  schema: "bugsbuddy.locked-cargo-notices/1", packages: results, failures, nonRegistry,
  scope: "Conservative union of Kani CLI, Kani release source and rustup source lockfiles; includes optional/dev dependencies. Not an exact linked-binary SBOM.",
  limitation: "The rustup source lockfile is not a proof of the installed binary's dependency resolution."
}, null, 2) + "\n");
console.log(JSON.stringify({ collected: results.length, missingNoticeText: results.filter(r => !r.notices.length).length,
  failures: failures.length, nonRegistry: nonRegistry.length }));
if (failures.length) process.exitCode = 2;
