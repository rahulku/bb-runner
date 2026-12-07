// Offline release policy. No registry access, credentials, builds or publication.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const approvalFile = "release/publication-approval.json";
const excluded = new Set([".git", "node_modules", "dist", "generated-artifacts"]);

export async function sourceFingerprint(directory = root) {
  const hash = createHash("sha256");
  async function visit(relative = "") {
    const entries = await fs.readdir(path.join(directory, relative), { withFileTypes: true });
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (excluded.has(entry.name) || name === approvalFile || name.endsWith(".tsbuildinfo")) continue;
      if (entry.isDirectory()) await visit(name);
      else {
        assert(entry.isFile(), `Unexpected non-regular release source: ${name}`);
        const bytes = await fs.readFile(path.join(directory, name));
        hash.update(`${name}\0${bytes.length}\0`);
        hash.update(bytes);
      }
    }
  }
  await visit();
  return `sha256:${hash.digest("hex")}`;
}

function publicUrl(value, name) {
  assert.equal(typeof value, "string", `${name} is required`);
  const url = new URL(value);
  assert(url.protocol === "https:" && !url.username && !url.password &&
    !url.search && !url.hash, `${name} must be a public HTTPS URL without credentials or a signed query`);
  assert(!["localhost", "example.com", "example.org", "example.net"].includes(url.hostname) &&
    !url.hostname.endsWith(".invalid"), `${name} must identify real review material`);
}

export function validateRelease({ publish, version, namespace = "", ref }, approval, fingerprint) {
  assert(["true", "false"].includes(publish), "Publish must explicitly be true or false");
  assert(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[a-z0-9]+(?:[.-][a-z0-9]+)*)?$/.test(version ?? ""),
    "Use a versioned tag such as 0.1.0; latest and arbitrary shell/tag text are forbidden");
  if (namespace) assert(/^[a-z0-9][a-z0-9_-]{1,38}$/.test(namespace), "Invalid Docker Hub namespace");
  if (publish === "true") {
    assert.equal(approval.schema, "bugsbuddy.runner-publication-approval/1");
    assert.equal(approval.enabled, true, "Publication is disabled in the committed approval file");
    assert.equal(ref, `refs/tags/v${version}`, "Publication must run from the matching versioned Git tag");
    assert(namespace, "A Docker Hub namespace is required for publication");
    assert.equal(approval.version, version, "Version does not match owner approval");
    assert.equal(approval.namespace, namespace, "Namespace does not match owner approval");
    assert(/^sha256:[a-f0-9]{64}$/.test(fingerprint ?? ""), "Missing source fingerprint");
    assert.equal(approval.sourceFingerprint, fingerprint, "Sources changed since release approval");
    assert.equal(approval.redistribution?.reviewed, true, "Third-party redistribution review is incomplete");
    publicUrl(approval.redistribution.noticeBundleUrl, "Notice bundle URL");
    publicUrl(approval.redistribution.correspondingSourceUrl, "Corresponding-source URL");
    assert.equal(approval.security?.reviewed, true, "Security review is incomplete");
    assert.equal(approval.security.knownLimitationsAccepted, true, "Known security limitations need explicit disposition");
    publicUrl(approval.security.reviewUrl, "Security review URL");
  }
  return { publish, version, namespace };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const command = process.argv[2];
  const fingerprint = await sourceFingerprint();
  if (command === "fingerprint") console.log(fingerprint);
  else {
    assert.equal(command, "check", "Usage: node scripts/release-policy.mjs fingerprint|check");
    const approval = JSON.parse(await fs.readFile(path.join(root, approvalFile), "utf8"));
    const result = validateRelease({
      publish: process.env.RELEASE_PUBLISH, version: process.env.RELEASE_VERSION,
      namespace: process.env.RELEASE_NAMESPACE ?? "", ref: process.env.GITHUB_REF,
    }, approval, fingerprint);
    if (process.env.GITHUB_OUTPUT)
      await fs.appendFile(process.env.GITHUB_OUTPUT,
        Object.entries(result).map(([key, value]) => `${key}=${value}\n`).join(""));
    console.log(JSON.stringify({ ...result, sourceFingerprint: fingerprint }, null, 2));
  }
}
