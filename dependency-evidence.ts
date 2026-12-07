import { createHash } from "node:crypto";
import { promises as fs, type Dirent } from "node:fs";
import path from "node:path";
import { parse } from "smol-toml";

const sha = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");

/** Identity of the bytes actually handed to offline compilation, not the
 * dependency names merely requested by the original manifest. No source bytes
 * or credentials are copied into database metadata. */
export async function preparedDependencyIdentity(root: string) {
  const read = (name: string) => fs.readFile(path.join(root, name), "utf8");
  const lockfile = await read("Cargo.lock").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  const config = await read(".cargo/config.toml").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  const vendor = path.join(root, "vendor");
  const entries: Dirent[] = await fs.readdir(vendor, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const packages = [];
  let fileCount = 0;
  let byteCount = 0;
  async function tree(directory: string, prefix = ""): Promise<string> {
    const files: [string, string][] = [];
    async function visit(dir: string, relative: string) {
      for (const entry of (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, "en"))) {
        const file = path.join(dir, entry.name);
        const name = `${relative}${entry.name}`;
        if (entry.isDirectory()) await visit(file, `${name}/`);
        else if (entry.isFile()) {
          const size = (await fs.stat(file)).size;
          if (++fileCount > 100000 || (byteCount += size) > 500 * 1024 * 1024) throw new Error("Dependency evidence exceeds resource limits.");
          files.push([name, sha(await fs.readFile(file))]);
        } else throw new Error("Dependency evidence requires regular vendored files; links are unsupported.");
      }
    }
    await visit(directory, prefix);
    return sha(JSON.stringify(files));
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, "en"))) {
    if (!entry.isDirectory()) throw new Error("Unsupported vendor entry.");
    const directory = path.join(vendor, entry.name);
    const manifest = parse(await fs.readFile(path.join(directory, "Cargo.toml"), "utf8"));
    const pkg = manifest.package as { name?: string; version?: string } | undefined;
    if (!pkg?.name || !pkg.version) throw new Error("Prepared dependency identity unavailable.");
    const checksums = JSON.parse(await fs.readFile(path.join(directory, ".cargo-checksum.json"), "utf8"));
    packages.push({ directory: entry.name, name: pkg.name, version: pkg.version,
      registryChecksum: checksums.package ?? null, treeSha256: await tree(directory) });
    if (packages.length > 256) throw new Error("Too many dependencies for retained reviewed-check evidence.");
  }
  const identity = { lockfile, lockfileSha256: lockfile === null ? null : sha(lockfile),
    cargoConfig: config, packages };
  if (Buffer.byteLength(JSON.stringify(identity)) > 80000) throw new Error("Dependency identity exceeds retention limit.");
  return { ...identity, identitySha256: sha(JSON.stringify(identity)) };
}

export type DependencyPreparationEvidence = {
  status: "prepared";
  mode: "included_vendor" | "restricted_download";
  command: string;
  workerImage?: string;
  identity: Awaited<ReturnType<typeof preparedDependencyIdentity>>;
};
