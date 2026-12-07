# SabkaProof Kani worker dependency policy

## Scoped repository runs

`POST /api/jobs` accepts `rustConfig` with a structured `scope` and `budget`:

```json
{
  "repositoryId": "<owned repository id>",
  "rustConfig": {
    "scope": {
      "kind": "function",
      "package": "speedate",
      "target": "speedate::date::parse"
    },
    "budget": {
      "timeoutSeconds": 120,
      "harnessTimeoutSeconds": 10,
      "unwind": 10
    }
  }
}
```

Crate scope requires a Cargo package name. Module/function scope requires a
Rust identifier path including the crate name; the optional package further
limits compilation. Selectors are literal identifiers, not regular expressions,
filesystem paths, Cargo options or shell commands. Module selection includes
its descendants, not similarly named modules. Reviewed scope is bound to the
submitted guided harness and explicit source review; it cannot name another
proof. The primary and supplementary evidence passes use the same settings.

Limits: 30–600 seconds per worker invocation (including compilation, scope
preflight and evidence), 1–60 seconds per harness, and 1–64 loop unwind.
Automatic runs use `--default-unwind`; reviewed runs use `--unwind` to override
the selected harness's attribute. Dependencies are still prepared separately
under the existing five-minute restricted preparation limit. Verification stays
offline, read-only and limited to 2 CPUs, 4 GiB memory, 256 processes, 512 MiB
general temporary space and a 10 GiB executable build workspace.

The normalized configuration is retained in each job's `rustConfig`, including
defaults for old API clients (repository scope, 120s/10s/unwind 10). Historical
jobs without configuration remain unrecorded, not retroactively labeled.
An invalid/nonexistent/unsupported target never falls back to a broad scan or
reports a successful empty check. CBMC rejects explicitly supplied Rust settings.

In pinned Kani 0.68.0, `--include-pattern` filters only automatic checks;
`--harness` cannot safely select automatic checks independently of the manual
summary. Module/function runs first list manual proofs offline without
verification. If the selected package contains manual proofs or contract
harnesses, they fail closed with a compatibility explanation. Use crate scope
or the reviewed-harness flow instead. This guard must remain until an actual
worker regression proves unrelated manual checks are excluded.

After building the worker, run:

```sh
pnpm --filter @workspace/api-server test:rust-scopes
pnpm --filter @workspace/api-server test:rust-scopes:worker
pnpm --filter @workspace/sabkaproof test:rust-scopes
```

The API suite uses a disposable database schema and isolated worker fixture.
The worker suite runs real offline checks for function/module/crate and exact
manual selection, out-of-scope failures, missing targets/packages and scope
isolation in the evidence retry.

## Guided harness pilot

The guided-authoring pilot supports `stepfunc/scursor`'s
`ReadCursor::read_bytes` at the template's reviewed commit. It generates an
editable scaffold for a 1–8-byte backing buffer, arbitrary prefix length and
arbitrary `usize` read count. This is template-based authoring, not AI generation.

The API requires an explicit review acknowledgement. It retains the submitted
source privately in App Storage, records its SHA-256 and review metadata, and
appends it only to the disposable staged checkout. A changed upstream commit is
rejected before execution. Nothing is pushed back to GitHub.

`runKani`'s optional harness selector becomes a quoted, validated environment
argument; guided runs use manual Kani selection rather than AutoHarness. The
supplementary evidence pass uses the same selection. No network, sandbox or
resource restrictions are relaxed.

Passing the selected harness does not validate its specification, establish
non-vacuity, or prove the repository. Metadata describes the original scaffold;
if the author edits its Rust, the retained source is authoritative. Source edits
and generation changes must clear the frontend review acknowledgement.

## Automatic input generation

New automatic jobs run `cargo --offline kani autoharness -Z autoharness
--bounded-arguments --constructor-args`. This uses Kani's symbolic values, not
one `Default::default()` example. Supported bounded values and constructor-derived
objects increase the eligible targets; this does not make all Rust APIs supported.
The installed Kani version determines bounds and constructor selection. Results
marked `(bounded)` hold only within the tool's bounds; `(ctor)` results only cover
states reachable through the selected constructor. Ordinary `Arbitrary` support
can make some slices eligible without a `(bounded)` marker.

Mined invariants remain disabled. They are heuristic, not reviewed specifications,
so automatically enabling them would turn inferred intent into apparent defects.
Manual reviewed-harness selection does not receive either AutoHarness option.
Both primary and evidence-only automatic passes use exactly the same options.

The host stamps a versioned execution-model line at the start of saved stdout,
even when verbose traces are truncated. The run page uses it to explain the
configured input model without retroactively relabeling old runs.

Run `pnpm --filter @workspace/api-server test:native-harnesses` after building both
worker images. It verifies real symbolic slice/constructor failures, manual
selection isolation and CBMC-generated C/C++ object environments.

## Failure evidence (Kani 0.68.0)

The worker first runs native `--output-format regular` verification. If it
fails, a separate evidence-only pass uses supported CBMC passthrough:

```sh
cargo --offline kani autoharness -Z autoharness --bounded-arguments --constructor-args -Z unstable-options \
  --output-format old --no-slice-formula --cbmc-args --xml-ui --trace
```

`old` sends CBMC output through without Kani's human-readable filtering.
`--xml-ui --trace` emits one XML document per harness with property-scoped
traces. `--no-slice-formula` retains assignments that formula slicing can omit
(including the manual proof's parameter value in the smoke fixture); it does
not change proof obligations. These flags are tested against real Rust failures,
not only `--help`. The worker stays offline and read-only.

The API keeps native verdicts authoritative. Supplementary XML never adds issues
or changes check statuses; evidence is attached only when the harness header,
property ID, function, and source location match uniquely across the two passes.
Ambiguous matches remain unavailable. The API parses each document independently
before reducing stored logs. A trace
can contain an instrumentation failure before the assertion, so its terminal
failure identifies the target property. Assignments remain execution steps;
only explicit `<input>` events populate inputs. Unsupported or interrupted
evidence stays partial/unavailable. Old summary-only output remains supported.
Legacy AutoHarness can exit zero on failed checks; raw reachability failures are
not user-facing defects. Native results determine the verification outcome.
Successful native runs do not need an evidence pass. Failed runs may take longer
because the evidence pass verifies the harnesses again within the job's existing
time and resource limits.

After changing this worker, rebuild the exact image used by the API:

```sh
docker build -t sabkaproof/kani-worker:rust-nightly-2026-08-21-kani-0.68.0 artifacts/api-server/kani-worker
pnpm --filter @workspace/api-server run test:counterexamples:real
```

The verification worker intentionally runs with Docker networking disabled.
It must never download a Rust crate while compiling or verifying an uploaded
or cloned project. When a source tree does not include `vendor/`, the API first
runs a separate restricted dependency-preparation container with networking
enabled. That container may run `cargo vendor`, but it does not compile source
or run build scripts. Kani then consumes the prepared tree with networking
disabled.

## Supported dependency strategy

Projects may commit a reviewed vendor tree generated from the exact
`Cargo.lock` used for verification:

```sh
cargo vendor vendor
```

The generated `.cargo/config.toml` should be committed alongside `vendor/`.
For archives that contain `vendor/` but omit that configuration, the worker
creates the equivalent crates.io source replacement before checking the
project. Vendored sources are made read-only inside the worker.

The worker runs `cargo metadata --offline` before Kani. This resolves the
complete dependency graph without compiling it and fails early if a crate,
version, or registry source is not available locally. The diagnostic explains
how to provide vendored dependencies; it does not suggest or attempt a
network fallback.

If no vendor tree is supplied, SabkaProof generates one in a restricted,
networked preparation stage with a 5-minute timeout, 1 CPU, 1 GB memory, and a
500 MB prepared-source limit. The actual Kani container remains offline.

## Regression test

Run the offline dependency regression suite against a local worker image:

```sh
docker build -t sabkaproof/kani-worker:rust-nightly-2026-08-21-kani-0.68.0 artifacts/api-server/kani-worker
KANI_TEST_IMAGE=sabkaproof/kani-worker:rust-nightly-2026-08-21-kani-0.68.0 pnpm --filter @workspace/api-server test:kani-worker
```

The suite uses Docker network isolation and real `cargo metadata --offline`
resolution. It stubs only the final Kani command so it can assert that a
vendored external crate reaches Kani, a missing crate exits first with the
documented guidance, and the API runner preserves both that guidance and its
`--network=none` worker argument. It also verifies a real build-script fixture:
Cargo-generated executables must run in the disposable `/workspace` tmpfs,
which is explicitly `exec,nosuid,nodev`. `/tmp` remains `noexec`, the container
root stays read-only, and verification networking stays disabled.

Kani 0.68.0 is paired with its upstream `nightly-2026-08-21` toolchain.
Use `--output-format regular`, not raw legacy CBMC output: Kani's native
processing interprets internal reachability properties before presenting
application-level verification results.

## Compiler-private Rust packages: confirmed compatibility blocker

The default worker does **not** support verifying packages importing Rust's
compiler-private crates, such as `rustc_driver`, `rustc_interface`, `rustc_middle`,
`rustc_public` and `rustc_session`. This includes the imports used by Kani's
`scanner` package. Ordinary Cargo dependency preparation is not the issue.

An isolated candidate with `rustc-dev`, `rust-src` and `llvm-tools-preview`
installed for the exact pinned nightly passed an ordinary offline `cargo check`
on an owned fixture importing all five crates. The same fixture still failed
under Kani's verification compiler:

- Without extra library paths: E0463, missing compiler-private crates.
- With the matching nightly's libraries made visible: E0152, duplicate
  `panic_impl` from the ordinary and Kani-model standard libraries.

Kani uses its own verification sysroot. Adding compiler-development components
to Rustup does not establish their compatibility with that sysroot. Do not
replace Kani's modeled standard library with ordinary Rust libraries, remove
the imports, or weaken checks to get a passing result.

The candidate is deliberately separate from the default worker and CLI setup.
It is a reproducible compatibility experiment, not a supported profile or fix:

```sh
docker build --platform linux/amd64 \
  -f artifacts/api-server/kani-worker/Dockerfile.compiler-dev-probe \
  -t sabkaproof/kani-worker:rust-nightly-2026-08-21-kani-0.68.0-compiler-dev \
  artifacts/api-server/kani-worker
pnpm --filter @workspace/api-server exec node ./kani-worker/tests/run-compiler-private-probe.mjs
```

The probe checks ordinary Cargo compilation, both Kani blockers, and a normal
Kani harness without compiler-private imports. A passing **probe** means the
compatibility matrix was reproduced; it does **not** mean compiler-private
verification succeeded. All compilation/checking occurs offline in restricted
containers; component downloads occur only while building the candidate.
