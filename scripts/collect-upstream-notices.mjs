// Supplemental upstream evidence. Downloads notice/source metadata only.
// Does not build, install, execute downloads, or approve redistribution.
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const out = path.resolve(process.argv[2] || "generated-artifacts/runner-release-review");
const sources = [];
let previous = [];
try { previous = JSON.parse(await fs.readFile(path.join(out, "upstream-sources.json"), "utf8")).sources; }
catch (error) { if (error.code !== "ENOENT") throw error; }
async function retain(name, url) {
  const filename = `upstream/${name}`;
  // Reuse only previously hashed snapshots of this exact URL, never an
  // unrecorded partial download or a different version's similarly named file.
  const cached = previous.find(p => p.file === filename && p.url === url);
  if (cached) {
    const bytes = await fs.readFile(path.join(out, filename));
    if (createHash("sha256").update(bytes).digest("hex") === cached.sha256) {
      sources.push({ ...cached, reusedSnapshot: true });
      return bytes.toString();
    }
  }
  let response, failure;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(45000),
        headers: { "User-Agent": "BugsBuddy-release-review" } });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
      failure = null;
      break;
    } catch (error) { failure = error; }
  }
  if (failure) throw failure;
  const bytes = Buffer.from(await response.arrayBuffer());
  await fs.mkdir(path.dirname(path.join(out, filename)), { recursive: true });
  await fs.writeFile(path.join(out, filename), bytes);
  sources.push({ file: filename, url, bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex") });
  return bytes.toString();
}
async function commit(repository, ref) {
  const metadata = JSON.parse(await retain(`${repository.replace("/", "-")}-${ref}-commit.json`,
    `https://api.github.com/repos/${repository}/commits/${ref}`));
  if (!/^[a-f0-9]{40}$/.test(metadata.sha)) throw new Error(`No resolved commit for ${repository}`);
  return metadata.sha;
}
const kani = "0d2328a93f0e0ff66132d6bfa1a7d884877cf862";
for (const file of ["LICENSE-APACHE", "LICENSE-MIT", "Cargo.lock", "tools/build-kani/license-notes.txt",
  "scripts/setup/install_kissat.sh", "scripts/check-cbmc-version.py"])
  await retain(`kani/${file}`, `https://raw.githubusercontent.com/model-checking/kani/${kani}/${file}`);
for (const version of ["6.10.0", "6.11.0"]) {
  const sha = await commit("diffblue/cbmc", `cbmc-${version}`);
  await retain(`cbmc-${version}/LICENSE`, `https://raw.githubusercontent.com/diffblue/cbmc/${sha}/LICENSE`);
  // The full source includes bundled SAT-solver notices, unlike the top-level
  // license alone. Retain the exact source snapshot for subsequent review.
  await retain(`cbmc-${version}/source.tar.gz`, `https://codeload.github.com/diffblue/cbmc/tar.gz/${sha}`);
}
const kissat = await commit("arminbiere/kissat", "rel-4.0.1");
await retain("kissat-4.0.1/LICENSE", `https://raw.githubusercontent.com/arminbiere/kissat/${kissat}/LICENSE`);
const cadical = await commit("arminbiere/cadical", "rel-3.0.0");
await retain("cadical-3.0.0/LICENSE", `https://raw.githubusercontent.com/arminbiere/cadical/${cadical}/LICENSE`);
await retain("tracing-tree/LICENSE-MIT",
  "https://raw.githubusercontent.com/Nadrieril/tracing-tree/841286bfffd3c2200810244506cd127013dbeff9/LICENSE-MIT");
await retain("tracing-tree/LICENSE-APACHE",
  "https://raw.githubusercontent.com/Nadrieril/tracing-tree/841286bfffd3c2200810244506cd127013dbeff9/LICENSE-APACHE");
await retain("minisat2/source.tar.gz",
  "https://deb.debian.org/debian/pool/main/m/minisat2/minisat2_2.2.1.orig.tar.gz");
const rustup = await commit("rust-lang/rustup", "edbc831ce");
for (const name of ["LICENSE-APACHE", "LICENSE-MIT", "Cargo.lock"])
  await retain(`rustup/${name}`, `https://raw.githubusercontent.com/rust-lang/rustup/${rustup}/${name}`);
const entities = JSON.parse(await retain("entities-3.1.0/registry.json",
  "https://registry.npmjs.org/@nodable%2fentities/3.1.0"));
if (!/^[a-f0-9]{40}$/.test(entities.gitHead)) throw new Error("Missing entities source commit");
await retain("entities-3.1.0/LICENSE",
  `https://raw.githubusercontent.com/nodable/val-parsers/${entities.gitHead}/LICENSE`);
// Vendor evidence for both independent classes of reported critical findings.
await retain("debian-zlib-CVE-2023-45853.html", "https://security-tracker.debian.org/tracker/CVE-2023-45853");
await retain("debian-linux-libc-dev.html", "https://packages.debian.org/bookworm/linux-libc-dev");
await retain("ubuntu-linux-libc-dev.html", "https://packages.ubuntu.com/noble/linux-libc-dev");
await retain("openssl-3.6-release-notes.html", "https://openssl-library.org/news/openssl-3.6-notes/");
await retain("openssl-20260825-advisory.txt", "https://openssl-library.org/news/secadv/20260825.txt");
await retain("openssl-20260929-advisory.txt", "https://openssl-library.org/news/secadv/20260929.txt");
const scanRoot = path.resolve("generated-artifacts/runner-security/reports");
const ids = new Set();
for (const tool of ["kani", "cbmc"]) {
  const scan = JSON.parse(await fs.readFile(path.join(scanRoot, `${tool}-after.json`), "utf8"));
  for (const result of scan.Results)
    for (const finding of result.Vulnerabilities || [])
      if (finding.Severity === "CRITICAL" && finding.PkgName === "linux-libc-dev") ids.add(finding.VulnerabilityID);
}
const queue = [...ids];
await Promise.all(Array.from({ length: 4 }, async () => {
  while (queue.length) {
    const id = queue.shift();
    await retain(`kernel-advisories/${id}.json`, `https://cveawg.mitre.org/api/cve/${id}`);
  }
}));
sources.sort((a,b) => a.file.localeCompare(b.file));
await fs.writeFile(path.join(out, "upstream-sources.json"), JSON.stringify({
  schema: "bugsbuddy.upstream-review-sources/1", fetchedAt: new Date().toISOString(), sources,
  limitation: "Exact source/notice snapshots do not prove build composition or fulfill corresponding-source delivery obligations."
}, null, 2) + "\n");
console.log(`Retained ${sources.length} upstream records, including ${ids.size} kernel advisory records.`);
