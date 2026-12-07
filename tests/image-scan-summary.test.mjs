import test from "node:test";
import assert from "node:assert/strict";
import { summarizeScan } from "../scripts/summarize-image-scans.mjs";

test("scan summaries preserve repeated package occurrences, unfixed risks and image identity", () => {
  const vulnerability = { VulnerabilityID: "owned-test", PkgName: "owned", Severity: "HIGH" };
  const report = { SchemaVersion: 2, Metadata: { ImageID: "owned-image" }, Results: [
    { Class: "os-pkgs", Vulnerabilities: [vulnerability, { ...vulnerability, FixedVersion: "2" }] },
  ] };
  const summary = summarizeScan(report, { Id: "owned-image", Size: 100 });
  assert.equal(summary.occurrences.HIGH, 2);
  assert.equal(summary.distinctAdvisories, 1);
  assert.equal(summary.fixListed.HIGH, 1);
  assert.equal(summary.outstandingCriticalHigh[0].fixed, null);
  assert.throws(() => summarizeScan(report, { Id: "different" }), /identity/);
  assert.throws(() => summarizeScan({ ...report, Results: [] }, { Id: "owned-image" }), /not a clean scan/);
});
