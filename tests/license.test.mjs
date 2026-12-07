import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("the runner carries the owner-approved MIT grant without approving publication or relicensing upstream code", async () => {
  const read = file => readFile(new URL(`../${file}`, import.meta.url), "utf8");
  const pkg = JSON.parse(await read("package.json"));
  const release = JSON.parse(await read("release/image-release.json"));
  assert.equal(pkg.license, "MIT");
  assert.equal(pkg.private, true);
  assert(pkg.files.includes("LICENSE") && pkg.files.includes("LICENSE-SCOPE.md"));
  assert(!pkg.files.includes("LICENSE-PENDING.md"));
  const license = await read("LICENSE");
  assert.match(license, /^MIT License/);
  assert.match(license, /Permission is hereby granted, free of charge/);
  assert.match(license, /THE SOFTWARE IS PROVIDED "AS IS"/);
  assert.match(await read("LICENSE-SCOPE.md"), /MIT does not relicense third-party software/);
  assert.equal(release.wrapperLicense.spdx, "MIT");
  assert.equal(release.wrapperLicense.ownerApproved, true);
  assert.equal(release.wrapperLicense.publicationApproved, false);
  assert.equal(release.status, "unpublished");
});
