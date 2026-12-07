# Local Docker integration verification

This records the **pre-hardening** images. New runtime recipes have their own
[security and Linux acceptance record](security-hardening/README.md).
The Mac receipts below do not accept the changed source fingerprints.

The owner selected **local Docker builds**, not independently published runner
releases. The host library remains a workspace dependency. No package or image
was published, and the release manifest remains unpublished.

## Built and probed locally

On Linux amd64 with Docker Engine 27.5.1:

| Worker | Local tag | Installed image ID |
| --- | --- | --- |
| Kani | `bugsbuddy/kani-worker:local-0.68.0` | `sha256:7b20fcb50bc9c74d4b12ba8e092f5b14df313b8dd51a5b0907dacf82e1810b38` |
| CBMC | `bugsbuddy/cbmc-worker:local-6.10.0` | `sha256:02a3febf9c9aec5a4390cdf188d40cf804ddb5ff442c208878099ae049df70ad` |

These are local image IDs, **not registry digests**. Rebuilding on another host
can yield different IDs. The source fingerprint label drives merge-time
rebuild decisions; native reports retain the actual resolved image ID.

## Checks performed

- Full workspace `pnpm run typecheck` passed.
- Runner offline suite: 16 checks passed, covering setup/doctor selection,
  no-pull behavior, shared deadlines, consent, cleanup and original evidence.
- `pnpm --filter @workspace/api-server test:result-parity`: 19 checks passed
  against the packaged CLI and hosted entry point using offline execution
  fixtures for Rust/C/C++ pass, failure, unknown, missing and timeout scenarios.
- `pnpm test:components`: 11 boundary checks passed, including an already-expired
  inherited deadline and preservation of native failures.
- `pnpm --filter @workspace/native-runner test:local`: real installed-image
  checks passed for manual Rust, function-scoped Rust, C and C++, with image IDs
  retained. The existing refusal to isolate automatic functions in a package
  containing manual proofs was also confirmed; it is not treated as a pass.
- The standalone real-Kani acceptance suite passed all 9 checks against
  `sha256:dd63b2692f5f545ec0c0f95be613a5753b13e317099c081ed3a40a316703c013`,
  built from the same Dockerfile and entrypoint before adding the source
  fingerprint label. It covered native build/test/verification, failure
  evidence, isolation and timeout cleanup. The final labeled image was
  exercised through the scoped/manual checks above.
- Repeated `pnpm runner:setup -- --if-needed` probed both unchanged images
  without rebuilding. The API restarted and `/api/healthz` returned `ok`.
- The public homepage rendered normally. No signed-in UI changes were made.

Only tiny owned fixtures were executed. No public crates were rerun, no AI
requests were made, and no reports were uploaded by these checks.

## Retained local rollback targets

The previous development images were left installed:

- Kani: `sha256:90db298fb3bdc42d5c21c8ad23e2019d9bf8bf2262ba89ccc13424013522571d`
- CBMC: `sha256:c689719c9476724eec1b7592184b39b4d7a50391aeb8ea16685bf08fb5587cea`

Use the corresponding per-tool image override for both CLI and service and
restart the service to select a retained image. These rollback IDs apply only
where those images are installed. The Linux checks alone do not establish
registry availability, redistribution permission, Apple Silicon acceptance or
production readiness. Apple Silicon results are recorded below.

## Apple Silicon acceptance: passed on the owner's Mac

On 2026-12-06, the owner executed the private test bundle on their authorized
local Mac and returned its results. The workspace checked the receipts against
the supplied bundle manifest, current worker-source fingerprints and exact owned
fixture hashes. This is **owner-run fixture acceptance on the recorded host**,
not a claim that the workspace accessed the Mac remotely or that every Mac,
image, repository or release is accepted.

### Actual host and image identities

The run lasted from `2026-12-06T21:37:46.849Z` to
`2026-12-06T21:38:51.277Z`:

- Host: `Mac17,3`, `darwin/arm64`, macOS `26.6`, Node.js `v26.13.1`.
- Docker: Linux `arm64`, Engine `29.9.3`, 10 CPUs and `8319438848` bytes RAM.
- Worker execution platform: `linux/amd64` under emulation.
- Packaged CLI: `0.1.30`, archive SHA-256
  `b6c0b369acb40c2516a66be1f4dd0f13667ca70cad785eb872793aae0ab24370`.

| Worker | Local tag | Docker-reported installed image ID |
| --- | --- | --- |
| Kani | `bugsbuddy/kani-worker:mac-acceptance-5f940a225607` | `sha256:4def73d3c02236ae28dfce4e7f1d22cc5452760c4bf9d9d7fc04b520b39dd207` |
| CBMC | `bugsbuddy/cbmc-worker:mac-acceptance-5f940a225607` | `sha256:c8bd5198684daf3d49cf20d3ce6509e5e343d17f1f0f594005037bce76a6aeb7` |

These IDs match the local BuildKit manifest-list exports reported by this
Docker engine. They are not evidence of registry publication. The Kani worker
reported Kani `0.68.0` with its bundled CBMC `6.11.0`; the separate C/C++ worker
reported CBMC `6.10.0`. These are distinct toolchains, not inconsistent versions
of a single worker. Build logs include cached layers; this was not a clean-cache
build or a measurement of first-install download time.

### Accepted checks and retained evidence

- Two explicit `docker build --platform linux/amd64` invocations succeeded.
  Both worker-source labels match the current Dockerfiles and entrypoints.
- The actual packaged CLI doctor reported both images ready, an emulated
  execution mode, and successful disposable read-only mount probes. Doctor
  with an intentionally missing image exited `2`, not a false ready result.
- Compatibility suite: 6 TAP tests passed (parent plus 5 subtests), covering
  manual Rust, function-scoped Rust, C, C++, and the expected refusal to isolate
  automatic checks in a package containing manual proofs.
- Real-container suite: 10 TAP tests passed (parent plus 9 subtests), covering
  native build/test, success and divide-by-zero failure evidence, compiler-error
  classification, UID/capability/filesystem/network restrictions, timeout cleanup,
  source immutability and the inherited global deadline.
- The original failure receipt retains `divide.assertion.1` and its 55-step
  native counterexample. Compiler rejection has no native checks and is not
  counted as a finding. No verdict was inferred from an exit code alone.
- The short inherited allocation passed `59999` milliseconds to the real
  Docker launch instead of granting another five minutes. An already-expired
  parent launched no Docker commands. The 16 separate offline tests also passed.
- A running sleeping container timed out and was removed before fallback
  cleanup. Subsequent inspections confirmed every recorded container was gone;
  fixture hashes before and after were identical.
- The Docker audit records 60 commands, including 2 explicit builds and 16
  worker launches. Every launch used `--pull=never` and `--network=none`;
  there were no pull commands, rejected commands or builds outside the build
  phase. Builds could download base images/toolchains; checks could not.
- Only owned fixtures were run. No public crates, AI calls, account connection,
  or service report uploads were part of this run. The owner manually returned
  the diagnostic archive for this review.

Receipts, native traces, Docker audit, build logs and TAP output are retained in
[`mac-acceptance/evidence-2026-12-06/`](mac-acceptance/evidence-2026-12-06/).
The received archive SHA-256 is
`e55aa43ab3df019999abf54d88bbee7a667553fe7a0b37291ac3bb997e8547a8`;
the supplied bundle source fingerprint is
`5f940a225607a3b23fdcec081d0a1494c6c0619d344b353bbdb7c465b99d14f3`.
Only user-home account prefixes were redacted in retained logs; native
verdicts and counterexample traces were not changed.

The tested bundle is deliberately retained unchanged, including its older
"Mac validation pending" doctor text. Current source now states the bounded
acceptance result without claiming a version/mount probe validates repositories.
Nothing was published, and this does not approve redistribution or production.

### Earlier workspace-only preflight

On 2026-12-06 at 16:24:44 UTC, the available environment reported:

- Workspace host: `Linux x86_64` (`uname -sm`).
- Docker server: `linux/amd64`, Engine `27.5.1` (`docker version`).
- Docker engine OS: `Ubuntu 24.04.4 LTS (containerized)`, architecture
  `x86_64` (`docker info`).
- Only configured Docker context: `default`, using
  `unix:///var/run/docker.sock` (`docker context ls`).

This is not an Apple Silicon host and cannot establish amd64 emulation
acceptance on macOS. No authorized Apple Silicon Docker endpoint was available
in the configured contexts. No workers were built and no compatibility,
container-acceptance or packaged CLI doctor checks were run for this attempt.
There are therefore no Apple Silicon image identities or acceptance results to
record. No public crates were run and no reports were uploaded.

At that point, Apple Silicon acceptance remained **pending**, including explicit local builds,
packaged CLI doctor, scoped/manual Rust and C/C++ fixtures, no implicit pulls,
mounted-source access, native evidence, timeout cleanup and the inherited
global deadline. Resume only with access to an authorized Apple Silicon host;
retain its actual host and image identities with the resulting evidence.

### Owner's Mac readiness and private handoff

The owner subsequently supplied Terminal output from their local Mac:
`arm64`, macOS `26.6`, Node.js `v26.13.1`; Docker reported
`linux/arm64`, Engine `29.9.3`, 10 CPUs and `8319438848` memory bytes.
These are **owner-reported preflight values**, not native acceptance receipts.
The Mac had neither pnpm nor a project checkout.

A private, self-contained handoff is available under
`mac-acceptance/`, with rebuild instructions and the exact run procedure in its
README. It includes the actual packaged CLI and the owned fixtures, and needs
no package manager on the Mac. Its Docker audit forbids pulls and builds
outside the explicit build phase; worker executions also require no network.
It records host details, image identities, CLI readiness, scoped/manual Rust,
C/C++, native evidence, timeout cleanup and the inherited deadline.

The handoff's 16 bundled offline tests and packaged CLI version smoke check
passed in the Linux workspace. These alone did **not** establish Apple Silicon
acceptance. The subsequent owner-run native receipts, reviewed above, resolved
the hardware blocker.
