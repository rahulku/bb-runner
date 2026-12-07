// Inspect a local BuildKit OCI layout without executing its image.
// Retain readable attestations and bind them to the exact amd64 manifest.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

export async function inspectOci(layout, output, tool) {
  assert(["kani", "cbmc"].includes(tool), "Unknown worker");
  const read = async descriptor => {
    assert(/^sha256:[a-f0-9]{64}$/.test(descriptor.digest ?? ""), "Invalid OCI digest");
    const bytes = await fs.readFile(path.join(layout, "blobs/sha256", descriptor.digest.slice(7)));
    assert.equal(`sha256:${createHash("sha256").update(bytes).digest("hex")}`, descriptor.digest);
    return JSON.parse(bytes);
  };
  const runtime = [], statements = [];
  const seen = new Set();
  async function visit(descriptor) {
    if (seen.has(descriptor.digest)) return;
    seen.add(descriptor.digest);
    const manifest = await read(descriptor);
    if (manifest.manifests) {
      for (const child of manifest.manifests) await visit(child);
    } else if (manifest.layers?.some(layer => layer.mediaType === "application/vnd.in-toto+json")) {
      for (const layer of manifest.layers) {
        assert.equal(layer.mediaType, "application/vnd.in-toto+json");
        statements.push(await read(layer));
      }
    } else {
      const config = await read(manifest.config);
      assert.equal(config.os, "linux");
      assert.equal(config.architecture, "amd64");
      runtime.push({ manifest: descriptor.digest, config: manifest.config.digest });
    }
  }
  const index = JSON.parse(await fs.readFile(path.join(layout, "index.json"), "utf8"));
  for (const descriptor of index.manifests) await visit(descriptor);
  assert.equal(runtime.length, 1, "Exactly one linux/amd64 executable is required");
  const sbom = statements.filter(s => s.predicateType === "https://spdx.dev/Document");
  const provenance = statements.filter(s => /^https:\/\/slsa\.dev\/provenance\/v/.test(s.predicateType));
  assert.equal(sbom.length, 1, "A single embedded SPDX SBOM is required");
  assert.equal(provenance.length, 1, "A single embedded provenance statement is required");
  await fs.mkdir(output, { recursive: true });
  const write = (suffix, value) => fs.writeFile(path.join(output, `${tool}-${suffix}.json`), JSON.stringify(value, null, 2) + "\n");
  const bindings = [...sbom, ...provenance].map(statement => ({
    predicateType: statement.predicateType,
    subjects: statement.subject ?? [],
  }));
  await write("oci-binding-diagnostics", { expectedManifest: runtime[0].manifest, bindings });
  for (const binding of bindings) {
    assert(Array.isArray(binding.subjects) && binding.subjects.length > 0,
      `Attestation subject is empty for ${binding.predicateType}; export the OCI image with an explicit --tag`);
    assert(binding.subjects.some(subject =>
      subject.digest?.sha256 === runtime[0].manifest.slice(7)),
    `Attestation subject does not match the executable for ${binding.predicateType}; see ${tool}-oci-binding-diagnostics.json`);
  }
  await write("sbom.spdx", sbom[0].predicate);
  await write("provenance", provenance[0]);
  await write("oci-identity", runtime[0]);
  return runtime[0];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert.equal(process.argv.length, 5, "Usage: node scripts/release-oci.mjs <layout> <output> kani|cbmc");
  console.log(await inspectOci(process.argv[2], process.argv[3], process.argv[4]));
}
