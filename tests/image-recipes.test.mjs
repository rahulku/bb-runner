import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("worker runtime recipes use pinned ABI-compatible bases and security updates", async () => {
  for (const tool of ["kani", "cbmc"]) {
    const recipe = await readFile(new URL(`../${tool}-worker/Dockerfile`, import.meta.url), "utf8");
    const stages = recipe.split(/^FROM /m).slice(1);
    assert.equal(stages.length, 2, "setup/build environment must be separate from runtime");
    for (const stage of stages)
      assert.match(stage.split("\n")[0], /@sha256:[a-f0-9]{64}(?: AS \w+)?$/);
    const runtime = stages[1];
    assert.match(runtime, /apt-get update/);
    assert.match(runtime, /apt-get upgrade -y/);
    assert.match(runtime, /--no-install-recommends/);
    assert.match(runtime, /rm -rf \/var\/lib\/apt\/lists\/\*/);
    assert.doesNotMatch(runtime, /COPY --from=\w+ \/ (?:\/|$)/m, "do not copy the whole build root");
    if (tool === "kani") {
      assert.match(runtime, /^debian:bookworm-slim@/);
      assert.match(runtime, /toolchains\/\$\{RUST_NIGHTLY\}-x86_64-unknown-linux-gnu/);
      assert.match(runtime, /COPY --from=builder \/usr\/local\/rustup\/update-hashes\//);
      assert.doesNotMatch(runtime, /chmod -R.*\/usr\/local\/rustup/, "avoid a duplicate runtime payload layer");
      assert.doesNotMatch(runtime, /COPY --from=builder \/usr\/local\/rustup\/ /);
      assert.match(runtime, /USER kani/);
    } else {
      assert.match(runtime, /^ubuntu:24\.04@/);
      assert.match(runtime, /\/usr\/local\/bin\/goto-harness/);
      assert.doesNotMatch(runtime, /COPY --from=verifier \/usr\/local\/bin\/ \/usr\/local\/bin\//);
      assert.match(runtime, /\/opt\/bugsbuddy-upstream-notices/);
    }
  }
});
