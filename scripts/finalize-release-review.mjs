// Verify the collected evidence and emit a compact tracked review plus a
// private legal-review sidecar. Never turn "collected" into release approval.
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { review } from "./review-critical-findings.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const release = JSON.parse(await fs.readFile(path.join(root, "release/image-release.json"), "utf8"));
const workspace = path.resolve(root, "../..");
const directory = path.resolve(process.argv[2] || path.join(workspace, "generated-artifacts/runner-release-review"));
const tracked = path.join(root, "release/security-hardening/release-review");
await fs.mkdir(tracked, { recursive: true });
const read = async name => JSON.parse(await fs.readFile(path.join(directory, name), "utf8"));
const sha = value => createHash("sha256").update(value).digest("hex");
const json = value => JSON.stringify(value, null, 2) + "\n";
const inventory = await read("inventory.json");
const critical = await review(directory);
const cargo = await read("cargo-notices.json");
const supplements = await read("cargo-upstream-notices.json");
const upstream = await read("upstream-sources.json");
const node = await read("node-runtime.json");
const lockScanBytes = await fs.readFile(path.join(directory, "supplemental-lock-scan.json"));
const lockScan = JSON.parse(lockScanBytes);
assert.equal(cargo.failures.length, 0, "source downloads must not be silently omitted");
assert.equal(inventory.nodeRuntimePackages, node.length);
for (const pkg of cargo.packages) {
  assert.equal(sha(await fs.readFile(path.join(directory, pkg.sourceArchive))), pkg.checksum);
  for (const notice of pkg.notices)
    assert.equal(sha(await fs.readFile(path.join(directory, "cargo-notices", `${pkg.name}-${pkg.version}`, notice.path))), notice.sha256);
}
for (const notice of supplements.sources)
  assert.equal(sha(await fs.readFile(path.join(directory, notice.file))), notice.sha256);
const supplemented = new Set(supplements.sources.map(s => s.package));
const unresolvedCargo = cargo.packages.filter(p => !p.notices.length &&
  !supplemented.has(`${p.name}-${p.version}`)).map(p => ({
    name: p.name, version: p.version, declaredLicense: p.license, lockfiles: p.lockfiles,
    status: "full-notice-text-or-proof-of-exclusion-required",
  }));
const components = [];
for (const tool of ["kani", "cbmc"]) {
  const payload = await fs.readFile(path.join(directory, tool, "copied-payload-sha256.txt"), "utf8");
  for (const line of payload.trim().split("\n")) {
    const match = line.match(/^([a-f0-9]{64})  (\/.+)$/);
    assert(match, "invalid payload checksum line");
    components.push({ tool, path: match[2], sha256: match[1] });
  }
}
const cargoVersion = await fs.readFile(path.join(directory, "kani/versions.txt"), "utf8");
assert(/OpenSSL 3\.6\.3/.test(cargoVersion), "Cargo changed: redo supplemental advisory review");
const summary = {
  schema: "bugsbuddy.runner-release-review/1",
  reviewedAt: new Date().toISOString(),
  status: "review-completed-with-release-blockers",
  localUseApproved: true, publicationApproved: false, redistributionReady: false,
  wrapperLicense: release.wrapperLicense ?? null,
  images: inventory.images,
  critical: {
    scannerOccurrencesUnchanged: critical.rawCriticalOccurrences,
    reviewedNotAffectedInRecordedPackages: critical.reviewedNotAffectedOccurrences,
    unresolvedOccurrences: critical.unresolvedCriticalOccurrences,
    scannerSuppressionsAdded: false,
  },
  notices: {
    installedImageNoticeFiles: Object.values(inventory.images).reduce((n,i) => n+i.noticeFiles, 0),
    nodeProductionPackages: node.length,
    nodeSupplement: "@nodable/entities@3.1.0 missing shipped text supplemented from its registry-pinned upstream commit.",
    conservativeRustRegistryPackages: cargo.packages.length,
    checksumVerifiedSourceArchives: cargo.packages.length,
    rustPackagesWithShippedNoticeText: cargo.packages.filter(p => p.notices.length).length,
    rustPackagesWithSupplementedNoticeText: supplemented.size,
    unresolvedRustNoticePackages: unresolvedCargo,
    gitDependency: {
      name: "tracing-tree", sourceCommit: "841286bfffd3c2200810244506cd127013dbeff9",
      status: "pinned-upstream-Apache-and-MIT-texts-collected",
    },
    exactLinkedCompositionEstablished: false,
    correspondingSourceDistributionEstablished: false,
  },
  supplementalFinding: {
    component: "Cargo 1.100.0-nightly, commit 514c56dd7321eecbfdcf9b6479519cf4edfab906",
    bundledOpenSSL: "3.6.3", bundledLibcurl: "8.21.0-DEV", bundledLibgit2: "1.9.6",
    status: "affected-version-present-reachability-review-required",
    advisoryExample: "CVE-2026-35189",
    upstreamSeverity: "Low",
    upstreamFixedVersion: "3.6.5",
    explanation: "OpenSSL documents a normal TLS peer-certificate memory-pressure path. Cargo can use TLS during explicitly consented dependency preparation. No exploit was run and feature-level reachability is not established.",
    source: "https://openssl-library.org/news/secadv/20260929.txt",
    decision: "Do not clear release solely from the OS package scan. Replace/rebuild the bundled client with patched dependencies or supply reviewed feature-level applicability evidence.",
  },
  supplementalLockScan: {
    sha256: sha(lockScanBytes),
    findings: (lockScan.Results || []).flatMap(result => (result.Vulnerabilities || []).map(v => ({
      target: result.Target, id: v.VulnerabilityID, package: v.PkgName,
      version: v.InstalledVersion, severity: v.Severity, url: v.PrimaryURL,
    }))),
    limitation: "Source-lock inventory, not binary composition. The scanner@0.0.0 match is a workspace package without a registry source; correspondence to the advisory's separate registry project is not established."
  },
  releaseBlockers: [
    "Bundled Cargo libraries need a patched build or evidenced advisory disposition; exact static-link composition remains incomplete.",
    "Resolve remaining full Rust notice texts or prove the relevant optional/platform packages were excluded from the Linux binaries.",
    "Establish corresponding-source distribution for redistributed GPL/LGPL OS components and exact upstream build composition.",
    ...(release.wrapperLicense?.ownerApproved ? [] : ["Owner approval of the BugsBuddy wrapper license remains outstanding."]),
    "Owner approval of publication destinations and exact release remains outstanding.",
  ],
  limitations: [
    "Linux installed-image IDs only; Mac source-matching builds have different identities and are not separately scanned here.",
    "All original high/medium/low scanner results remain retained and are not waived.",
    "No signed provenance, signed VEX, legal opinion or security certification is claimed.",
    "Existing local defaults and Linux/Mac acceptance are unchanged.",
  ],
  rawEvidenceDirectory: path.relative(workspace, directory),
};
await fs.writeFile(path.join(tracked, "review.json"), json(summary));
await fs.writeFile(path.join(tracked, "critical-applicability.json"), json(critical));
await fs.writeFile(path.join(tracked, "copied-components.json"), json({
  schema: "bugsbuddy.copied-payload-inventory/1", components,
  scope: "Every regular file under copied non-dpkg payload roots, not a static-link SBOM."
}));
await fs.writeFile(path.join(tracked, "node-runtime.json"), json(node));
await fs.writeFile(path.join(tracked, "upstream-sources.json"), json(upstream));
await fs.writeFile(path.join(directory, "critical-applicability.json"), json(critical));
// Bundle notice evidence and indexes, excluding the larger corresponding-source
// caches. The resulting archive is explicitly not a complete source offer.
await fs.copyFile(path.join(tracked, "review.json"), path.join(directory, "review.json"));
await fs.copyFile(path.join(tracked, "README.md"), path.join(directory, "README.md"));
await fs.copyFile(path.join(root, "release/NOTICES.md"), path.join(directory, "NOTICES.md"));
await fs.writeFile(path.join(directory, "upstream/minisat2/LICENSE"),
  execFileSync("tar", ["-xOzf", path.join(directory, "upstream/minisat2/source.tar.gz"), "minisat2-2.2.1/LICENSE"]));
const members = ["README.md", "NOTICES.md", "inventory.json", "review.json", "critical-applicability.json",
  "upstream-sources.json", "node-runtime.json", "cargo-notices.json", "cargo-upstream-notices.json", "supplemental-lock-scan.json",
  "kani/installed-notices.tgz", "cbmc/installed-notices.tgz", "node", "cargo-notices", "cargo-upstream-notices",
  "kani/dynamic-links.txt", "cbmc/dynamic-links.txt", "upstream/minisat2/LICENSE",
  ...upstream.sources.filter(s => !s.file.endsWith(".tar.gz")).map(s => s.file)];
const archive = path.join(path.dirname(directory), "bugsbuddy-runner-notice-review.tgz");
execFileSync("tar", ["-czf", archive, "-C", directory, ...members], { timeout: 120000 });
const archiveReceipt = { file: path.relative(workspace, archive),
  sha256: sha(await fs.readFile(archive)), bytes: (await fs.stat(archive)).size,
  completeRedistributionBundle: false,
  limitation: "Legal-review sidecar only. Original source archives remain in the ignored evidence directory; corresponding-source delivery is not established." };
await fs.writeFile(path.join(tracked, "notice-archive.json"), json(archiveReceipt));
console.log(json({ critical: summary.critical, copiedPayloadFiles: components.length,
  unresolvedRustNotices: unresolvedCargo.length, releaseStatus: summary.status, archive: archiveReceipt }));
