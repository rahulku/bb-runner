import type { ProofCoverage, ProofCoverageTarget } from "./types";
import { KANI_EVIDENCE_MARKER } from "./kani-evidence";
import type { VerificationResult } from "./verification-types";

export function reportedPropertyCounts(result: Pick<VerificationResult, "verified" | "failed" | "skipped">) {
  return {
    verified: result.verified.filter(check => check.propertyId).length,
    failed: result.failed.filter(check => check.propertyId).length,
    skipped: result.skipped.filter(check => check.propertyId).length,
  };
}

/** Read native execution observations only. Property locations are NOT an
 * inventory of checked functions, and supplementary traces are not verdicts. */
export function kaniCoverage(output: string, workerImage: string): ProofCoverage {
  const native = output.split(KANI_EVIDENCE_MARKER)[0];
  const coverage = baseCoverage(workerImage, native);
  coverage.bounds.push("AutoHarness bounds are tool-generated unless explicitly reported below; per-harness annotations may override defaults.");
  const configured = native.match(/^BUGSBUDDY_KANI_CONFIG (.+)$/m)?.[1];
  const defaults = native.match(/Note that `kani autoharness` sets default[^\n]+/);
  if (configured) coverage.bounds.push(configured);
  else if (defaults) coverage.bounds.push(defaults[0]);
  else coverage.bounds.push("Effective unwind and input bounds were not fully reported.");
  coverage.limitations.push("Numerical generated input bounds and manual harness assumptions are unavailable unless explicitly retained here. A passed bounded or constructor-based target must not be read as an unbounded input proof.");
  coverage.assumptions.push("AutoHarness covers only eligible inputs; bounded arguments and constructor-reachable states may restrict the input domain. Caller preconditions are not inferred. Mined invariants are not approved contracts.");

  const headers = [...native.matchAll(/^(Checking harness (.+?)\.\.\.|Autoharness: Checking function (.+?) against (.+?)\.\.\.)\r?$/gm)];
  for (let i = 0; i < headers.length; i++) {
    const header = headers[i];
    const block = native.slice(header.index, headers[i + 1]?.index ?? native.length);
    // Do not let later aggregate summaries turn an unfinished target green.
    const body = block.split(/^(?:Manual Harness Summary:|Autoharness Summary:)/m)[0];
    const verdict = body.match(/^VERIFICATION(?::-)?\s+(SUCCESSFUL|FAILED)\s*$/m)?.[1];
    coverage.targets.push({
      name: header[2] ?? header[3],
      kind: header[2] ? "harness" : "function",
      status: verdict === "SUCCESSFUL" ? "verified" : verdict === "FAILED" ? "failed" : "unknown",
      detail: header[4] ? `Reported input domain: ${header[4]}` : "Manual proof harness; body and annotations define its assumptions and bounds.",
    });
  }

  // Kani's tables include the crate, avoiding collisions between names shared
  // by multiple crates. Prefer these identities to unqualified progress lines.
  let section: "selected" | "skipped" | "summary" | undefined;
  const tableNames = new Set<string>();
  for (const line of native.split(/\r?\n/)) {
    if (/Kani generated automatic harnesses/.test(line)) section = "selected";
    else if (/Kani did not generate automatic harnesses for \d+ function/.test(line)) {
      section = "skipped";
      coverage.limitations.push(line.trim());
    } else if (/Skipped Functions:/.test(line)) {
      section = /Skipped Functions: None/.test(line) ? undefined : "skipped";
      if (section) coverage.limitations.push(line.trim());
    } else if (/Autoharness Summary:/.test(line)) section = "summary";
    else if (/^(?:Checking harness|Autoharness: Checking function|Manual Harness Summary:|Complete -)/.test(line)) section = undefined;
    if (!section || !line.startsWith("|")) continue;
    const cells = line.split("|").slice(1, -1).map(cell => cell.trim());
    if (cells.length < 2 || /^(Crate|Function|Selected Function)$/i.test(cells[0]) || cells.some(cell => /^(Selected Function|Verification Result)$/.test(cell))) continue;
    const name = `${cells[0]}::${cells[1]}`;
    tableNames.add(name);
    const status = section === "skipped" ? (/unsupported/i.test(cells.slice(2).join(" ")) ? "unsupported" : "skipped")
      : section === "summary" ? tableStatus(cells[cells.length - 1]) : "unknown";
    const existing = coverage.targets.find(t => t.name === name && t.kind === "function");
    const target: ProofCoverageTarget = { name, kind: "function", status, detail: cells.slice(2).join(" · ") || "Selected by AutoHarness; completion not yet reported." };
    if (existing) Object.assign(existing, target);
    else coverage.targets.push(target);
  }
  // Progress names may be unqualified; retain them only if no unique qualified
  // table row already identifies the same target.
  coverage.targets = coverage.targets.filter(t => t.kind !== "function" || tableNames.has(t.name) ||
    [...tableNames].filter(name => name.endsWith(`::${t.name}`)).length !== 1);
  if (/truncated/i.test(native)) coverage.limitations.push("Worker output was truncated; target inventory may be incomplete.");
  return coverage;
}

function tableStatus(value: string): ProofCoverageTarget["status"] {
  if (/^success$/i.test(value)) return "verified";
  if (/^failure$/i.test(value)) return "failed";
  if (/unsupported/i.test(value)) return "unsupported";
  if (/timeout|skipped/i.test(value)) return "skipped";
  return "unknown";
}

export function cbmcCoverage(output: string, workerImage: string, omittedFiles: string[] = []): ProofCoverage {
  const coverage = baseCoverage(workerImage, output);
  coverage.bounds = [
    "Loop unwind: 8, with unwinding assertions; object bits: 10.",
    "Generated pointer tree depth: 0–2 (null allowed); generated arrays: 1–8 elements.",
    "Per-target timeout: 20 seconds. Worker timeout: 10 minutes.",
  ];
  coverage.assumptions = ["Globals retain initializers. Pointer/length relationships, ownership rules and application caller preconditions are not inferred."];
  const targets = new Map<string, ProofCoverageTarget>();
  for (const match of output.matchAll(/^BUGSBUDDY_CBMC_TARGET\t([^\t\n]+)\t([^\t\n]+)\t([^\t\n]+)\t([^\r\n]*)/gm)) {
    const [, file, name, state, detail] = match;
    const kind = name === "-" ? "source_file" : "function";
    targets.set(`${file}\t${name}`, {
      name: kind === "source_file" ? file : `${file}::${name}`, kind,
      status: state === "verified" || state === "failed" || state === "unsupported" || state === "skipped" ? state : "unknown",
      detail,
    });
  }
  coverage.targets = [...targets.values(), ...omittedFiles.map(name => ({
    name, kind: "source_file" as const, status: "skipped" as const,
    detail: "Not selected: contract-bearing translation units took priority.",
  }))];
  coverage.limitations.push("At most 500 source files are considered. Build, vendor, dependency directories and symlinks are excluded; this is not a repository-wide build.");
  return coverage;
}

function baseCoverage(workerImage: string, output: string): ProofCoverage {
  return {
    version: 1, sourceRevision: "", workerImage, inventoryComplete: false,
    toolVersions: [...new Set(output.match(/^(?:Kani Rust Verifier |CBMC (?:version )?|rustc |BUGSBUDDY_TOOLCHAIN )[^\r\n]+/gm) ?? [])],
    targets: [], bounds: [], assumptions: [],
    limitations: [
      "Only the listed targets and modeled inputs were checked, not the whole repository. Property counts are not function or harness counts.",
      "The full repository target inventory and eligibility denominator are unknown. Unlisted functions are unverified.",
      "A worker image reference is recorded as configured for this execution; a mutable tag alone is not an immutable image digest.",
    ],
  };
}
