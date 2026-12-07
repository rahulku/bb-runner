# Standalone runner release

This project builds a host library and pinned Rust and C/C++ images. Nothing has been
published. The current local development tag is not proof of registry ownership
or availability. Source hashes and benchmark baseline identity are retained in
`image-release.json`; registry digest and local image ID are deliberately separate.

The owner approved the hardened images as local defaults, not for publication.
See
[the security comparison](security-hardening/README.md) for fresh scans, Linux
acceptance, remaining risks and the separate Mac acceptance requirement.
Historical validation below does not automatically transfer to changed images.

## Local Docker integration (not a published release)

The owner selected local builds for BugsBuddy development. Both the CLI and
hosted adapters consume the workspace host library and the same local tags:

- Rust: `bugsbuddy/kani-worker:security-20261206`
- C/C++: `bugsbuddy/cbmc-worker:security-20261206`

The previous `local-0.68.0` and `local-6.10.0` tags remain installed for rollback.
This local adoption does not waive outstanding advisories or accept the changed
images on every Mac. Fresh owner-run acceptance of the hardened sources
[passed on the recorded Apple Silicon host](security-hardening/MAC-ACCEPTANCE.md).
See the exact identities and rollback procedure in the
[local adoption record](security-hardening/LOCAL-ADOPTION.md).

On the Docker-capable machine that runs the service, from the workspace root:

```sh
pnpm runner:setup          # explicit build + readiness probes, both languages
pnpm runner:setup -- --check  # readiness only; never builds or pulls
pnpm runner:setup -- --if-needed # rebuild only missing/changed local sources
# Optional single language: pnpm runner:setup -- kani
```

For an installed CLI, `bugsbuddy setup --tool kani` and
`bugsbuddy setup --tool cbmc` build these same tags from the bundled worker
sources. Docker daemons on different machines have separate images: run setup
on each host. Do not mount an untrusted user's Docker socket into the service.
The hosted service never runs setup at startup or on an analysis request.
The existing post-merge setup calls `--if-needed` for both languages, so merging
does not rely on images built in a task's environment. Source fingerprints are
stored as image labels; unchanged sources and available pinned overrides are
only probed, not rebuilt.

After setup, `pnpm --filter @workspace/native-runner test:local` exercises tiny
owned fixtures through the existing scoped/manual Rust and C/C++ adapters.
It does not build images, rerun public crates, request AI or upload reports.

Setup may download build dependencies. Checks and probes use `--pull=never`;
verification remains offline. Setup reports each new local image ID and the
previous image ID, if present. Execution records the resolved image ID in the
original evidence. These local IDs are not registry digests or release acceptance.

`KANI_WORKER_IMAGE` (or legacy `SABKAPROOF_RUNNER_IMAGE`) and `CBMC_WORKER_IMAGE`
override selection consistently in setup, doctor, CLI execution and hosted
checks. Immutable image IDs/digests can be used for execution but not as build
destinations. Keep the same overrides for the CLI and hosted process if comparing
their results. Set any overrides before starting the process.

Before changing an existing installation, retain its installed image IDs:

```sh
docker image inspect sabkaproof/kani-worker:rust-nightly-2026-08-21-kani-0.68.0 --format '{{.Id}}'
docker image inspect sabkaproof/cbmc-worker:cbmc-6.10.0 --format '{{.Id}}'
```

If a legacy tag is absent, retain the image ID of the currently configured tag
instead. To roll back, use those retained IDs as the per-tool image overrides
and restart the hosted process; use the same overrides for CLI commands. Do not
prune the prior images until local acceptance is complete. Source, reports,
upload consent and the shared inherited five-minute deadline are unchanged.

This local choice does **not** approve repository creation, package publication,
registry pushes, redistribution or a production rollout. The release gates below
and the unpublished approval fields in `image-release.json` remain in force.

## Prepare independent source roots

The [handoff summary](HANDOFF.md) is the starting point for closing the local
extraction and preparing a private standalone checkout.

From the BugsBuddy workspace, run `node scripts/export-analysis-components.mjs`.
The ignored `generated-artifacts/component-projects/runner` root contains no
service, engine, generated web API, account, model, database or storage dependency.
Copy this directory anywhere, then run:

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
```

Node 22+ is required. The exported engine root independently includes its runner,
portable contracts and SSDF helper as workspace packages. Run `pnpm install
--ignore-scripts`, `pnpm run build:all`, and `pnpm run build:cli` there. The CLI
archive remains installable without a service login. AI consent and optional
account/upload adapters remain separate from native execution.

## Image build and acceptance — on a Docker-capable host

Ordinary builds and offline tests do not start Docker. Real acceptance on the
workspace's available Docker Engine is recorded in
[LOCAL-VALIDATION.md](LOCAL-VALIDATION.md), with a separate security/notice review
that currently blocks publication. This is not registry or release approval.
After approving a local release name:

```sh
docker build --platform linux/amd64 -t <approved-local-tag> kani-worker
docker image inspect <approved-local-tag>
```

Run the image with the host library's enforced non-root UID, no-new-privileges,
dropped capabilities, read-only root and source, offline network, CPU/memory/PID
and tmpfs limits. A bare `docker run` does **not** enforce these protections.
Native arm64 is unsupported; Apple Silicon uses amd64 emulation.

Check manual and automatic selection, included/excluded targets, offline vendor
inputs, retained counterexamples, failed compilation and cancellation/cleanup.
Use tiny owned fixtures, not a public-crate rerun batch. Real image acceptance is
still a release gate: offline/fake-worker tests are not verifier validation.
The standalone project has its own owned acceptance fixtures and needs no
service checkout:

```sh
image_id="$(docker image inspect <approved-local-tag> --format '{{.Id}}')"
pnpm test:container "$image_id"
```

The wrapper retains `generated-artifacts/container-acceptance.tap` and raw
`generated-artifacts/container-evidence.json`, including native output, source
hashes and observed timeout cleanup. It clears stale receipts before each valid
invocation. These generated files are ignored; preserve a checksummed private
archive and commit a small review receipt when recording a release candidate.

The opt-in native CI job builds only a local acceptance image; it does not
publish. Ordinary `pnpm test` invokes no Docker. Broader legacy selection,
retained dependency bundles, C/C++ compatibility and CLI/website parity retain
their existing BugsBuddy integration suites. This focused image acceptance
must not be presented as completion of that larger compatibility matrix.

## Licensing and redistribution

For the prepared, disabled-by-default GitHub release workflow, see
[Docker Hub release instructions](DOCKERHUB.md). Candidate-only runs do not push.

The owner selected **MIT** for BugsBuddy-owned runner code; see `../LICENSE`
and `../LICENSE-SCOPE.md`. Publication destinations remain unapproved. Exported
packages remain marked private to prevent accidental publication. This does
not restrict the MIT grant. Preserve the Rust image's upstream license files and
Kani/CBMC/toolchain notices; copying a project does not grant third-party rights.
Before distribution, record every installed component/version/license and review
redistribution obligations, including solver binaries and the pinned generator.
Do not infer all image content is covered by the wrapper's MIT license.

Before a push, produce and review:

- a full image SBOM (for example, Syft SPDX JSON);
- an image vulnerability scan (for example, Trivy JSON), with reviewed exceptions;
- Docker BuildKit provenance and a source revision/source-archive hash;
- tool versions, actual local image ID and registry digest after approved upload;
- native fixture acceptance receipts and license/NOTICE inventory.

Only after the owner approves destination repositories, package names, licenses,
Docker Hub namespace and exact release may a release operator create repositories
or push images/packages. Install explicitly with `docker pull <approved-repo>@sha256:…`
before analysis; never implicitly pull a mutable tag during verification.

## Compatibility surface

`bugsbuddy.runner/1` is the validated request protocol: trusted hosts grant source
handles, not arbitrary filesystem paths. Requests do not accept shell scripts,
Docker flags, credentials or model prompts. The library provides typed native,
probe, build, test and consented preparation operations.

`internal/*` exports are transitional in-process adapters for existing scoped,
manual, streamed and C/C++ callers. They are not an untrusted remote execution
API. Original policy hashes, selection behavior and logs remain unchanged.
The engine still selects targets/properties and owns scheduling decisions.
The preparation adapter retains dependency bundles; the simple protocol preparation
operation emits diagnostics only and does not claim a reusable retained bundle.
