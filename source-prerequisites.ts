import { promises as fs, constants } from "node:fs";
import path from "node:path";

/** Do not follow source links: snapshots omit them, including linked ancestors. */
export async function sourcePathStatus(root: string, relative: string, kind: "file" | "directory") {
  const base = await fs.realpath(root);
  const candidate = path.resolve(base, relative);
  if (candidate !== base && !candidate.startsWith(base + path.sep)) return "outside snapshot";
  try {
    const real = await fs.realpath(candidate);
    if (real !== candidate) return "symbolic path omitted by snapshot";
    const stat = await fs.lstat(real);
    return (kind === "file" ? stat.isFile() : stat.isDirectory()) ? null : `not a ${kind}`;
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return "missing";
    throw error;
  }
}

const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";

/** Static .gitmodules inspection only. Never invokes Git or trusts submodule URLs. */
export async function inspectSubmoduleSource(root: string): Promise<string[]> {
  const blockers: string[] = [];
  let modules = 0, declarations = 0;
  async function visit(directory: string, depth: number) {
    if (depth > 16 || ++modules > 256) throw new Error("Submodule inspection exceeded its bounded inspection budget.");
    const relative = path.posix.join(directory, ".gitmodules");
    const status = await sourcePathStatus(root, relative, "file");
    if (status === "missing") return;
    if (status) { blockers.push(`Cannot inspect ${JSON.stringify(relative)}: ${status}. Restore a regular in-snapshot .gitmodules file before checking.`); return; }
    const file = await fs.open(path.join(root, relative), constants.O_RDONLY | constants.O_NOFOLLOW);
    let text: string;
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > 65536) throw new Error(`${relative} exceeds the 64 KiB inspection limit.`);
      text = await file.readFile("utf8");
    } finally { await file.close(); }
    let submodule = false;
    for (const line of text.split(/\r?\n/)) {
      if (/^\s*\[/.test(line)) { submodule = /^\s*\[submodule\s+"(?:[^"\\]|\\.)*"\s*\]\s*(?:[#;].*)?$/i.test(line); continue; }
      if (!submodule || !/^\s*path\s*=/i.test(line)) continue;
      if (++declarations > 2048) throw new Error("Submodule inspection exceeded 2,048 declared paths.");
      const raw = line.replace(/^\s*path\s*=\s*/i, "");
      // Git config quoting is not TOML. Refuse unsupported escaping rather than
      // inventing a path or ever evaluating shell/config expansions.
      const match = raw.match(/^(?:"([^"\\]*)"|([^"#;\\]*?))\s*(?:[#;].*)?$/);
      const target = match ? (match[1] ?? match[2].trim()) : "";
      if (!target || path.posix.normalize(target) === "." || path.posix.isAbsolute(target) || target.split("/").some(p => p === ".." || p === ".git") || /[\x00-\x1f\\]/.test(target)) {
        blockers.push(`Unsupported submodule path in ${JSON.stringify(relative)}. Review .gitmodules and restore source inside the repository before checking.`);
        continue;
      }
      const source = path.posix.join(directory, target);
      const problem = await sourcePathStatus(root, source, "directory");
      let empty = false;
      if (!problem) {
        const handle = await fs.opendir(path.join(root, source));
        empty = true;
        for await (const entry of handle) {
          if (entry.name !== ".git") { empty = false; break; }
        }
      }
      if (problem || empty) {
        blockers.push(`Missing Git submodule source at ${JSON.stringify(source)} (${problem ?? "empty checkout"}), declared in ${JSON.stringify(relative)}. ` +
          `Review the submodule URL and trust this repository first. If you consent to fetching source, run manually: git -C ${quote(path.resolve(root, directory))} submodule update --init --recursive -- ${quote(target)}. ` +
          "Then rerun readiness. No submodules were fetched; registry downloads or credentials do not restore this local source.");
      } else await visit(source, depth + 1);
    }
  }
  await visit("", 0);
  return blockers;
}
