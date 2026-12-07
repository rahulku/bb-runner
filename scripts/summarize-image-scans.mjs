// Summarize complete, unfiltered Trivy JSON; never equate scan completion
// or absent fix metadata with acceptance. The raw reports remain authoritative.
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";

export function summarizeScan(report, image) {
  if (report.SchemaVersion !== 2 || !Array.isArray(report.Results) ||
      !report.Results.some(result => result.Class === "os-pkgs"))
    throw new Error("Missing recognized OS vulnerability results; not a clean scan.");
  if (report.Metadata?.ImageID !== image.Id)
    throw new Error("Scan identity differs from the inspected local image.");
  const occurrences = report.Results.flatMap(result =>
    (result.Vulnerabilities ?? []).map(v => ({ ...v, target: result.Target, type: result.Type })));
  const severities = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "UNKNOWN"];
  const count = values => Object.fromEntries(severities.map(s => [s, values.filter(v => v.Severity === s).length]));
  return {
    imageId: image.Id, sizeBytes: image.Size,
    sourceSha256: image.Config?.Labels?.["bugsbuddy.worker-source-sha256"] ?? null,
    os: report.Metadata.OS,
    occurrences: count(occurrences),
    fixListed: count(occurrences.filter(v => Boolean(v.FixedVersion))),
    distinctAdvisories: new Set(occurrences.map(v => v.VulnerabilityID)).size,
    scannedTargets: report.Results.map(r => ({ target: r.Target, type: r.Type })),
    outstandingCriticalHigh: occurrences.filter(v => ["CRITICAL", "HIGH"].includes(v.Severity)).map(v => ({
      id: v.VulnerabilityID, package: v.PkgName, installed: v.InstalledVersion,
      fixed: v.FixedVersion || null, status: v.Status ?? null, severity: v.Severity,
      source: v.DataSource?.ID ?? null, target: v.target, type: v.type,
    })),
  };
}

async function main(directory) {
  const hashes = {};
  async function load(name) {
    const bytes = await readFile(path.join(directory, name));
    hashes[name] = createHash("sha256").update(bytes).digest("hex");
    return JSON.parse(bytes);
  }
  const database = await load("database.json");
  const workers = {};
  for (const tool of ["kani", "cbmc"]) {
    const pair = {};
    for (const phase of ["before", "after"]) {
      const report = await load(`${tool}-${phase}.json`);
      const [image] = await load(`${tool}-${phase}-image.json`);
      pair[phase] = summarizeScan(report, image);
    }
    workers[tool] = pair;
  }
  const summary = {
    schema: "bugsbuddy.runner-image-security/1", recordedAt: new Date().toISOString(),
    scanner: "Trivy 0.61.1", database, hashes, workers,
    acceptance: "Not a release approval. No suppressions or risk exceptions accepted.",
    limitations: [
      "Counts are package/advisory occurrences, not confirmed exploits.",
      "Downloaded verifier binaries, bundled solvers and Rust toolchains need supplemental review; absent Cargo findings do not establish safety.",
      "Native fixture and Mac acceptance are separate from vulnerability scan completion.",
    ],
  };
  await writeFile(path.join(directory, "comparison.json"), JSON.stringify(summary, null, 2) + "\n");
  for (const [tool, pair] of Object.entries(workers))
    console.log(tool, JSON.stringify({ before: pair.before.occurrences, after: pair.after.occurrences,
      bytesBefore: pair.before.sizeBytes, bytesAfter: pair.after.sizeBytes }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main(process.argv[2] ?? ".");
