import test from "node:test";
import assert from "node:assert/strict";
import { classifyCritical } from "../scripts/review-critical-findings.mjs";

test("critical header classification requires both actual package evidence and a kernel advisory", () => {
  const finding = { Severity: "CRITICAL", PkgName: "linux-libc-dev", VulnerabilityID: "CVE-test" };
  const proof = { headerOnly: true, noKernelPackage: true, kernelAdvisory: true };
  assert.equal(classifyCritical(finding, proof).status, "not_affected");
  for (const field of Object.keys(proof))
    assert.equal(classifyCritical(finding, { ...proof, [field]: false }).status, "under_investigation");
  assert.equal(classifyCritical({ ...finding, PkgName: "linux-image" }, proof).status, "under_investigation");
});

test("MiniZip review does not generalize to another zlib CVE or an unproven binary", () => {
  const finding = { Severity: "CRITICAL", PkgName: "zlib1g", VulnerabilityID: "CVE-2023-45853" };
  const proof = { debianMiniZipNotBuilt: true, noMiniZipPackage: true, noMiniZipSymbols: true };
  assert.equal(classifyCritical(finding, proof).status, "not_affected");
  for (const field of Object.keys(proof))
    assert.equal(classifyCritical(finding, { ...proof, [field]: false }).status, "under_investigation");
  assert.equal(classifyCritical({ ...finding, VulnerabilityID: "CVE-new" }, proof).status, "under_investigation");
  assert.equal(classifyCritical({ ...finding, PkgName: "copied-static-lib" }, proof).status, "under_investigation");
  assert.throws(() => classifyCritical({ ...finding, Severity: "HIGH" }, proof));
});
