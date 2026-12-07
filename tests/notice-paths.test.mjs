import { test } from "node:test";
import assert from "node:assert/strict";
import { isNoticePath } from "../scripts/notice-paths.mjs";

test("collects conventional notices, REUSE licenses and AUTHORS license terms", () => {
  for (const name of ["crate/LICENSE", "crate/LICENSES/MIT.txt",
    "crate/LICENSES/Apache-2.0.txt", "crate/AUTHORS", "crate/COPYRIGHT",
    "crate/NOTICE.txt", "crate/licenses/third-party.txt"])
    assert.equal(isNoticePath(name), true, name);
  assert.equal(isNoticePath("crate/legal/terms.txt", "crate/legal/terms.txt"), true);
});

test("does not mistake binary library names or ordinary source for notices", () => {
  for (const name of ["crate/lib/libwinapi_oemlicense.a", "crate/src/main.rs",
    "crate/README.md", "crate/licensed-code.rs"])
    assert.equal(isNoticePath(name), false, name);
});
