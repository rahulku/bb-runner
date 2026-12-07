const EXCERPT_BYTE_LIMIT = 16000;
/** Replace fixed engine paths, never customer paths. */
export function publicPaths(text: string) {
  return text
    .replace(/\/home\/runner\/\.rustup\/toolchains\/[\w.-]+\/lib\/rustlib\/src\/rust\//g, "<toolchain-src>/")
    .replace(/\/home\/kani\/\.kani\/kani-[\d.]+\/library\//g, "<pinned-engine-library>/")
    .replace(/\/workspace\/\.cargo-target\/[^\s"]*/g, "<build-output>")
    .replace(/\/workspace\//g, "<crate-root>/");
}
export function functionDefinitions(model: string) {
  const defs = new Map<string, string>();
  const re = /^\/\/ ([^\n]+)\n(?:\/\/ file [^\n]*\n)?([^\n]*\))\n\{\n([\s\S]*?)\n\}\n/gm;
  for (const m of model.matchAll(re)) if (!defs.has(m[1])) defs.set(m[1], `${m[2]}\n{\n${m[3]}\n}`);
  return defs;
}
/** Exact retained generator model, not a reconstructed counterexample. */
export function harnessExcerpt(model: string, target: string) {
  const defs = functionDefinitions(model);
  const entry = defs.get("kani::internal::automatic_harness");
  if (!entry) throw new Error("Generated model has no automatic harness definition");
  const included = [{ name: "kani::internal::automatic_harness", code: entry }];
  const queue = [entry], seen = new Set(["kani::internal::automatic_harness", target]);
  let budget = EXCERPT_BYTE_LIMIT - entry.length, omitted = 0;
  while (queue.length) {
    const body = queue.shift()!;
    for (const call of body.matchAll(/(?:=|^\s*)([A-Za-z_<][^=;\n]*?)\((?=[^\n]*\);)/gm)) {
      const name = call[1].trim();
      if (seen.has(name) || !defs.has(name)) continue;
      seen.add(name);
      if (!/kani::any|Arbitrary|::any_|kani::internal::|::new\b|::from\b|::with_|kani::assume/.test(name)) continue;
      const code = defs.get(name)!;
      if (code.length > budget || included.length >= 24) { omitted++; continue; }
      included.push({ name, code }); budget -= code.length; queue.push(code);
    }
  }
  return { functions: included.map(f => ({ name: publicPaths(f.name), code: publicPaths(f.code) })), omittedFunctions: omitted };
}
