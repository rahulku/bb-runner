import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import os from "node:os";
import { inspectOci } from "../scripts/release-oci.mjs";

async function fixture(fn, { omitSbom = false, wrongSubject = false, emptySubject = false } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "runner-oci-fixture-"));
  const layout = path.join(root, "layout"), output = path.join(root, "output");
  await fs.mkdir(path.join(layout, "blobs/sha256"), { recursive: true });
  const blob = async value => {
    const bytes = Buffer.from(JSON.stringify(value));
    const digest = createHash("sha256").update(bytes).digest("hex");
    await fs.writeFile(path.join(layout, "blobs/sha256", digest), bytes);
    return { digest: `sha256:${digest}`, size: bytes.length };
  };
  try {
    const config = await blob({ os: "linux", architecture: "amd64" });
    const executable = await blob({ config, layers: [] });
    const statement = type => ({
      _type: "https://in-toto.io/Statement/v0.1", predicateType: type,
      subject: emptySubject ? [] : [{ digest: { sha256: wrongSubject ? "b".repeat(64) : executable.digest.slice(7) } }],
      predicate: { ownedFixture: true },
    });
    const layers = [];
    for (const type of [omitSbom ? null : "https://spdx.dev/Document", "https://slsa.dev/provenance/v0.2"].filter(Boolean))
      layers.push({ ...await blob(statement(type)), mediaType: "application/vnd.in-toto+json" });
    const attestation = await blob({ layers });
    const index = await blob({ manifests: [executable, attestation] });
    await fs.writeFile(path.join(layout, "index.json"), JSON.stringify({ manifests: [index] }));
    await fn({ layout, output, executable, config });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}

test("OCI evidence extraction binds readable SBOM and provenance to the actual executable", () => fixture(async f => {
  const identity = await inspectOci(f.layout, f.output, "kani");
  assert.equal(identity.manifest, f.executable.digest);
  assert.equal(identity.config, f.config.digest);
  assert.equal(JSON.parse(await fs.readFile(path.join(f.output, "kani-sbom.spdx.json"))).ownedFixture, true);
  assert.match(await fs.readFile(path.join(f.output, "kani-provenance.json"), "utf8"), /slsa/);
}));
test("OCI release evidence rejects missing SBOM and mismatched attestation subjects", async () => {
  for (const options of [{ omitSbom: true }, { wrongSubject: true }])
    await fixture(f => assert.rejects(inspectOci(f.layout, f.output, "cbmc")), options);
});
test("OCI release evidence rejects tampered content-addressed metadata", () => fixture(async f => {
  await fs.writeFile(path.join(f.layout, "blobs/sha256", f.config.digest.slice(7)), "{}");
  await assert.rejects(inspectOci(f.layout, f.output, "kani"));
}));
test("unnamed BuildKit exports fail with a tag hint and retain binding diagnostics", () => fixture(async f => {
  await assert.rejects(inspectOci(f.layout, f.output, "kani"), /subject is empty.*explicit --tag/);
  const diagnostic = JSON.parse(await fs.readFile(path.join(f.output, "kani-oci-binding-diagnostics.json")));
  assert.equal(diagnostic.expectedManifest, f.executable.digest);
  assert(diagnostic.bindings.every(binding => binding.subjects.length === 0));
  await assert.rejects(fs.stat(path.join(f.output, "kani-oci-identity.json")), { code: "ENOENT" });
}, { emptySubject: true }));
