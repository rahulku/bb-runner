export function relativePath(value: unknown, allowDot = false): string {
  if (allowDot && value === ".") return ".";
  if (typeof value !== "string" || value.length > 300 ||
      !/^[A-Za-z0-9_.\-/]+$/.test(value) || value.startsWith("/") ||
      value.split("/").some(part => !part || part === ".." || part === "." || part === ".git"))
    throw new Error("Paths must be repository-relative, without traversal, symlinks outside the checkout or shell syntax.");
  return value;
}
