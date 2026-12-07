import assert from "node:assert/strict";

export function pinnedNoticeSource(repository, commit, sourcePath = "") {
  const url = new URL(repository.replace(/^git\+/, ""));
  assert(url.origin === "https://github.com" && !url.username && !url.password,
    "no supported public GitHub source identity");
  const segments = url.pathname.split("/").filter(Boolean);
  assert(segments.length >= 2 && (segments.length === 2 ||
    ["tree", "blob"].includes(segments[2])), "unsupported repository URL");
  const project = segments[1].replace(/\.git$/, "");
  assert(/^[A-Za-z0-9_.-]+$/.test(segments[0]) && /^[A-Za-z0-9_.-]+$/.test(project));
  assert(/^[a-f0-9]{40}$/.test(commit), "no pinned source commit");
  assert(!sourcePath.startsWith("/") && !sourcePath.includes("\\") &&
    sourcePath.split("/").every(s => s !== ".."), "unsafe source subdirectory");
  return {
    repository: `https://github.com/${segments[0]}/${project}`,
    base: `https://raw.githubusercontent.com/${segments[0]}/${project}/${commit}/`,
    prefixes: [...new Set(["", sourcePath ? sourcePath.replace(/\/?$/, "/") : ""])],
  };
}
