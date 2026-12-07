// An explicit, evidence-checked applicability review, separate from the raw
// scanner reports. Does not install scanner ignore rules or approve a release.
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

export function classifyCritical(finding, proof) {
  assert.equal(finding.Severity, "CRITICAL");
  if (finding.PkgName === "linux-libc-dev" && proof.headerOnly &&
      proof.noKernelPackage && proof.kernelAdvisory) {
    return { status: "not_affected", justification: "vulnerable_code_not_present",
      scope: "Installed user-space header package only; not the Docker host/VM kernel.",
      reason: "The advisory describes kernel implementation code. This exact binary package contains only user-space .h files and documentation, not that implementation." };
  }
  if (["zlib1g", "zlib1g-dev"].includes(finding.PkgName) &&
      finding.VulnerabilityID === "CVE-2023-45853" &&
      proof.debianMiniZipNotBuilt && proof.noMiniZipPackage && proof.noMiniZipSymbols) {
    return { status: "not_affected", justification: "vulnerable_code_not_present",
      scope: "These exact Debian zlib binary packages only, not unrelated bundled libraries.",
      reason: "Debian explicitly excludes contrib/minizip from these bookworm zlib builds. MiniZip packages are absent and the installed shared/static libz symbol inventories contain no vulnerable MiniZip entry points." };
  }
  return { status: "under_investigation", reason: "No reviewed applicability rule and supporting evidence for this occurrence." };
}

export async function review(directory) {
  const inventory = JSON.parse(await fs.readFile(path.join(directory, "inventory.json"), "utf8"));
  const upstream = JSON.parse(await fs.readFile(path.join(directory, "upstream-sources.json"), "utf8"));
  // Fail closed if any cited snapshot or installed-image evidence changed.
  const evidenceHashes = {};
  for (const [filename, record] of [...Object.entries(inventory.evidence),
    ...upstream.sources.map(s => [s.file, s])]) {
    const bytes = await fs.readFile(path.join(directory, filename));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), record.sha256, filename);
    evidenceHashes[filename] = record.sha256;
  }
  const statements = [];
  const scanRoot = path.resolve("generated-artifacts/runner-security/reports");
  const vendorZlib = await fs.readFile(path.join(directory, "upstream/debian-zlib-CVE-2023-45853.html"), "utf8");
  for (const tool of ["kani", "cbmc"]) {
    const bytes = await fs.readFile(path.join(scanRoot, `${tool}-after.json`));
    const scan = JSON.parse(bytes);
    assert.equal(scan.Metadata.ImageID, inventory.images[tool].imageId);
    evidenceHashes[`${tool}-after.json`] = createHash("sha256").update(bytes).digest("hex");
    const packages = await fs.readFile(path.join(directory, tool, "packages.tsv"), "utf8");
    const headerFiles = await fs.readFile(path.join(directory, tool, "linux-libc-dev-sha256.txt"), "utf8");
    const packageNames = packages.trim().split("\n").map(s => s.split("\t")[0]);
    for (const result of scan.Results) {
      for (const finding of result.Vulnerabilities || []) {
        if (finding.Severity !== "CRITICAL") continue;
        let description, source;
        if (finding.PkgName === "linux-libc-dev") {
          const filename = `upstream/kernel-advisories/${finding.VulnerabilityID}.json`;
          const advisory = JSON.parse(await fs.readFile(path.join(directory, filename), "utf8"));
          assert.equal(advisory.cveMetadata.cveId, finding.VulnerabilityID);
          assert.equal(advisory.cveMetadata.state, "PUBLISHED");
          description = advisory.containers.cna.descriptions.map(d => d.value).join("\n");
          source = `https://www.cve.org/CVERecord?id=${finding.VulnerabilityID}`;
        } else source = "https://security-tracker.debian.org/tracker/CVE-2023-45853";
        const symbols = tool === "kani"
          ? await fs.readFile(path.join(directory, tool, "zlib-symbols.txt"), "utf8") : "";
        const proof = {
          headerOnly: headerFiles.trim().split("\n").every(line => /^[a-f0-9]{64}  \/usr\/(?:include\/.*\.h|share\/doc\/)/.test(line)),
          noKernelPackage: !packageNames.some(name => /^(linux-image|linux-modules)/.test(name)),
          kernelAdvisory: /In the Linux kernel, the following vulnerability has been resolved/.test(description || ""),
          debianMiniZipNotBuilt: /contrib\/minizip not built/.test(vendorZlib),
          noMiniZipPackage: !packageNames.some(name => /^(minizip|libminizip)/.test(name)),
          noMiniZipSymbols: symbols.length > 1000 && !/\bzipOpenNewFileInZip/.test(symbols),
        };
        statements.push({ imageId: inventory.images[tool].imageId, tool,
          vulnerability: finding.VulnerabilityID, package: finding.PkgName,
          version: finding.InstalledVersion, originalSeverity: finding.Severity,
          vendorSource: source, ...classifyCritical(finding, proof) });
      }
    }
  }
  return { schema: "bugsbuddy.critical-applicability-review/1", reviewedAt: new Date().toISOString(),
    rawCriticalOccurrences: statements.length,
    reviewedNotAffectedOccurrences: statements.filter(s => s.status === "not_affected").length,
    unresolvedCriticalOccurrences: statements.filter(s => s.status !== "not_affected").length,
    scannerSuppressionsAdded: false, publicationApproved: false,
    limitations: [
      "These statements apply only to the recorded packages in exact Linux image IDs.",
      "Host/VM kernel security remains a separate operator responsibility.",
      "High/medium/low advisories and statically bundled components are not cleared by this review.",
      "Not a signed VEX attestation or third-party security certification."
    ], statements, evidenceHashes };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = path.resolve(process.argv[2] || "generated-artifacts/runner-release-review");
  const result = await review(directory);
  await fs.writeFile(path.join(directory, "critical-applicability.json"), JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify({ raw: result.rawCriticalOccurrences,
    notAffectedInRecordedPackages: result.reviewedNotAffectedOccurrences,
    unresolved: result.unresolvedCriticalOccurrences }));
}
