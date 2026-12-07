import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("OCI candidate exports have a name before BuildKit constructs attestation subjects", async () => {
  const workflow = await readFile(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");
  const build = workflow.match(/docker buildx build\s+\\[\s\S]*?"\$tool-worker"/)?.[0];
  assert(build, "Expected the worker build command");
  assert.match(build, /--tag "bugsbuddy-runner-\$tool:candidate"/);
  assert.match(build, /--provenance=mode=max --sbom=true/);
  assert.match(build, /--output "type=oci,tar=false,/);
  assert.match(workflow, /default: false/);
  assert.match(workflow, /\*-oci-binding-diagnostics\.json/);
  assert.equal((workflow.match(/repository="\$NAMESPACE\/bb-\$tool-worker"/g) ?? []).length, 2);
});

test("JavaScript workflow actions are pinned to reviewed Node 24 releases", async () => {
  const pins = {
    "actions/checkout": "d23441a48e516b6c34aea4fa41551a30e30af803",
    "actions/setup-node": "249970729cb0ef3589644e2896645e5dc5ba9c38",
    "actions/upload-artifact": "b7c566a772e6b6bfb58ed0dc250532a479d7789f",
    "actions/download-artifact": "37930b1c2abaa49bbe596cd826c3c89aef350131",
    "pnpm/action-setup": "fc06bc1257f339d1d5d8b3a19a8cae5388b55320",
  };
  for (const file of ["checks.yml", "release.yml"]) {
    const workflow = await readFile(new URL(`../.github/workflows/${file}`, import.meta.url), "utf8");
    for (const [, action, revision] of workflow.matchAll(/uses:\s*([\w/-]+)@(\S+)/g))
      if (pins[action]) assert.equal(revision, pins[action], `Review the action runtime before updating ${action}`);
  }
});
