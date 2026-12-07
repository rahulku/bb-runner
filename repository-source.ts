import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
export class RepositorySourceError extends Error {
  constructor(public readonly category: "missing_branch" | "unavailable" | "timeout" | "invalid_source", message: string) {
    super(message); this.name = "RepositorySourceError";
  }
}
export function validateRepositorySource(url: string, branch?: string) {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port ||
      !["github.com", "gitlab.com", "bitbucket.org"].includes(parsed.hostname) || parsed.search || parsed.hash) {
    throw new RepositorySourceError("invalid_source", "Use a public HTTPS GitHub, GitLab or Bitbucket repository URL without credentials or query parameters.");
  }
  if (branch && (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(branch) || branch.includes("..") || branch.endsWith("/"))) {
    throw new RepositorySourceError("invalid_source", "The saved branch name is invalid.");
  }
}
export function branchFromRemote(output: string, requested?: string): string {
  const remoteDefault = /^ref:\s+refs\/heads\/([^\r\n\t ]+)\s+HEAD\s*$/m.exec(output)?.[1];
  const branches = output.split(/\r?\n/).flatMap(line => {
    const match = /^[a-f0-9]{40,64}\s+refs\/heads\/(.+)$/.exec(line);
    return match ? [match[1]] : [];
  });
  if (requested && !branches.includes(requested)) {
    throw new RepositorySourceError("missing_branch",
      `The configured branch "${requested}" does not exist in this repository.${remoteDefault ? ` Its default branch is "${remoteDefault}".` : ""} No source was analyzed. Correct the repository branch before retrying.`);
  }
  const selected = requested || remoteDefault;
  if (!selected) throw new RepositorySourceError("unavailable", "The repository did not advertise a default branch. It may be empty or inaccessible.");
  return selected;
}
export async function resolveRepositoryBranch(url: string, requested?: string) {
  validateRepositorySource(url, requested);
  let output: string;
  try {
    ({ stdout: output } = await exec("git", ["ls-remote", "--symref", url, "HEAD", ...(requested ? [`refs/heads/${requested}`] : [])], {
      timeout: 20_000, maxBuffer: 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_LFS_SKIP_SMUDGE: "1" },
    }));
  } catch (error) {
    throw sourceFailure(error);
  }
  return branchFromRemote(output, requested);
}
export function sourceFailure(error: unknown, branch?: string): RepositorySourceError {
  if (error instanceof RepositorySourceError) return error;
  const info = error as { stderr?: string; killed?: boolean; code?: string };
  // Classify provider diagnostics, but never expose raw stderr, commands or URLs.
  if (info.killed || info.code === "ETIMEDOUT") return new RepositorySourceError("timeout", "Repository access timed out. Retry when the Git host is reachable.");
  if (branch && /Remote branch .+ not found|couldn't find remote ref/i.test(info.stderr ?? "")) {
    return new RepositorySourceError("missing_branch", `The configured branch "${branch}" was not found. Correct the repository branch before retrying discovery.`);
  }
  return new RepositorySourceError("unavailable", "The repository could not be downloaded. Check its public URL and access permissions, or retry if the Git host is unavailable. Private repository discovery is not supported yet.");
}
