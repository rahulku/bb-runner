import { NativeInventorySchema } from "./inventory";
import { ANALYSIS_TIMEOUT_SECONDS } from "./analysis-budget";

export const SCHEDULE_BUDGET = {
  // Legacy budget fields remain readable, but are aliases of the single ceiling,
  // never independent stage allocations. Every command uses the remaining clock.
  totalSeconds: ANALYSIS_TIMEOUT_SECONDS, buildSeconds: ANALYSIS_TIMEOUT_SECONDS, targetSeconds: ANALYSIS_TIMEOUT_SECONDS,
  logBytes: 67108864, maxTargets: 1000,
} as const;
export const TRACE_BUDGET = { totalBytes: 4194304, targetBytes: 262144, targetSeconds: ANALYSIS_TIMEOUT_SECONDS } as const;
export type RustTarget = { name: string; kind: "automatic" | "manual" | "blocked"; reason?: string };
export function targetsFromLists(value: unknown): { crate: string; targets: RustTarget[] } {
  const data = NativeInventorySchema.parse(value);
  const flatten = (list: typeof data.manual, kind: "standard-harnesses" | "contract-harnesses") => {
    const values = Object.values(list[kind]).flat();
    if (new Set(values).size !== values.length || values.length !== list.totals[kind]) throw new Error("Ambiguous Kani target inventory.");
    return values;
  };
  const manual = flatten(data.manual, "standard-harnesses");
  const contracts = flatten(data.manual, "contract-harnesses");
  const all = flatten(data.all, "standard-harnesses");
  if (JSON.stringify([...contracts].sort()) !== JSON.stringify(flatten(data.all, "contract-harnesses").sort())) throw new Error("Contract inventories disagree.");
  if (manual.some(name => !all.includes(name))) throw new Error("Manual and automatic inventories disagree.");
  const automatic = all.filter(name => !manual.includes(name));
  const mixed = manual.length + contracts.length > 0;
  const targets: RustTarget[] = [
    ...manual.map(name => ({ name, kind: "manual" as const })),
    ...automatic.map(name => mixed
      ? { name, kind: "blocked" as const, reason: "Pinned Kani cannot isolate automatic checks from manual proofs in this package." }
      : { name, kind: "automatic" as const }),
    ...contracts.map(name => ({ name, kind: "blocked" as const, reason: "Contract-harness scheduling is not supported by this pinned adapter." })),
  ].sort((a, b) => a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind));
  if (targets.length > SCHEDULE_BUDGET.maxTargets || new Set(targets.map(t => t.name)).size !== targets.length) throw new Error("Target inventory exceeds its budget or contains ambiguous names.");
  return { crate: data.crate, targets };
}

export const INIT_RUST_WORKSPACE = `set -eu
cp -R /source/. /workspace/
cd /workspace
if [ -d vendor ] && [ ! -f .cargo/config ] && [ ! -f .cargo/config.toml ]; then
 mkdir -p .cargo
 printf '[source.crates-io]\\nreplace-with = "vendored"\\n[source.vendored]\\ndirectory = "vendor"\\n' >.cargo/config.toml
fi
cargo metadata --offline --format-version 1 --no-deps > /tmp/bugsbuddy-cargo.json
`;
export const INVENTORY_RUST = `set -eu
cd /workspace
rm -f kani-list.json
cargo --offline kani "--package=$BB_PACKAGE" --lib list --format json
cp kani-list.json /tmp/bugsbuddy-manual.json
rm -f kani-list.json
cargo --offline kani autoharness -Z autoharness --bounded-arguments --constructor-args "--package=$BB_PACKAGE" --lib --list --format json
jq -n --arg package "$BB_PACKAGE" --slurpfile cargo /tmp/bugsbuddy-cargo.json --slurpfile manual /tmp/bugsbuddy-manual.json --slurpfile all kani-list.json '{crate: ([$cargo[0].packages[] | select(.name == $package) | .targets[] | select((.kind|index("lib")) or (.kind|index("rlib"))) | .name] | if length == 1 then .[0] else error("Ambiguous library target") end), manual: $manual[0], all: $all[0]}' > /tmp/bugsbuddy-inventory.json
`;

export const SELECTED_RUST = `set -eu
cd /workspace
if [ "$BB_KIND" = automatic ]; then
 set -- autoharness -Z autoharness --bounded-arguments --constructor-args --include-pattern "$BB_PATTERN" "--package=$BB_PACKAGE" --lib
else
 set -- "--package=$BB_PACKAGE" --lib --harness "$BB_TARGET" --exact
fi
if [ "$BB_PHASE" = build ]; then
 cargo --offline kani "$@" --only-codegen --default-unwind "$BB_UNWIND"
elif [ "$BB_PHASE" = evidence ]; then
 printf '\\nBUGSBUDDY_KANI_EVIDENCE_BEGIN\\n'
 cargo --offline kani "$@" -Z unstable-options --harness-timeout "\${BB_SECONDS}s" --default-unwind "$BB_UNWIND" --output-format old --cbmc-args --xml-ui --trace
else
 if [ "$BB_KIND" = automatic ]; then set -- "$@" --gen-c; fi
 cargo --offline kani "$@" -Z unstable-options --harness-timeout "\${BB_SECONDS}s" --default-unwind "$BB_UNWIND" --output-format regular
fi
`;
export const exactRustPattern = (crate: string, name: string) => "^" + `${crate}::${name}`
  .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  // Kani rejects literal whitespace before regex parsing. Encode each exact
  // code point, not "." or "\\s", which could select a different function.
  .replace(/\s/gu, c => c.codePointAt(0)! <= 0xff
    ? `\\x${c.codePointAt(0)!.toString(16).padStart(2, "0")}`
    : `\\x{${c.codePointAt(0)!.toString(16)}}`) + "$";
