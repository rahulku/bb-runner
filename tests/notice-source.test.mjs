import { test } from "node:test";
import assert from "node:assert/strict";
import { pinnedNoticeSource } from "../scripts/notice-source.mjs";

const sha = "a".repeat(40);
test("normalizes pinned monorepo and dot-git repository identities", () => {
  const source = pinnedNoticeSource(
    "https://github.com/example/project/tree/main/component", sha, "component");
  assert.equal(source.base, `https://raw.githubusercontent.com/example/project/${sha}/`);
  assert.deepEqual(source.prefixes, ["", "component/"]);
  assert.equal(pinnedNoticeSource("https://github.com/example/project.git", sha).repository,
    "https://github.com/example/project");
});
test("rejects unpinned sources, credentials and unsafe output prefixes", () => {
  for (const [repo, commit, subdir] of [
    ["https://github.com/example/project", "main", ""],
    ["https://github.com/example/project", sha, "../escape"],
    ["https://github.com/example/project", sha, "/absolute"],
    ["https://user:password@github.com/example/project", sha, ""],
    ["https://elsewhere.test/example/project", sha, ""],
  ]) assert.throws(() => pinnedNoticeSource(repo, commit, subdir));
});
