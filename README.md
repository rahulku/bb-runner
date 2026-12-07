# BugsBuddy native runner

A standalone project containing **the verifier images and their host execution
library**. No BugsBuddy account, AI provider, service, database or storage is
required. The host library starts and limits containers, captures native
evidence, enforces the caller's remaining analysis time and removes containers.
It does not choose product requirements or generate AI checks.

**Status:** standalone source; Docker images and npm package unpublished. BugsBuddy-owned runner code is
licensed under [MIT](LICENSE); see [license scope](LICENSE-SCOPE.md).
The selected source repository is
[`rahulku/bb-runner`](https://github.com/rahulku/bb-runner), and the selected
Docker Hub namespace is `rahulskumar`. The initial runner-only upload to that
private source repository is approved. The public package name and the exact
image release remain separate approvals. Third-party redistribution
requirements remain.

See the [runner handoff](release/HANDOFF.md) for the completion status,
independent verification commands and remaining public-distribution work.

For BugsBuddy's local Docker integration, run `pnpm runner:setup` from the
workspace root, or `bugsbuddy setup --tool kani` / `--tool cbmc` from an installed
CLI. Setup is explicit, never part of verification or service startup. See
`release/README.md` for matching CLI/service image selection and rollback.

## Project contents

| Path | Responsibility |
| --- | --- |
| `kani-worker/` | Pinned Rust/Kani image and entrypoint |
| `cbmc-worker/` | C/C++ compatibility image, with separate native acceptance |
| `src/index.ts`, `runner.ts`, `protocol.ts` | Validated host library API |
| `runtime.ts`, `platform.ts`, `budget.ts` | Process/container isolation, supervision and shared clock |
| `tests/library.test.mjs` | Offline runner-only checks; never starts Docker |
| `tests/fixtures/` | Tiny owned Rust sources; no downloaded public crates |
| `tests/container.acceptance.mjs` | Explicitly requested real-image checks |
| `examples/check.mjs` | Account-free local use of the built library |
| `.github/workflows/checks.yml` | Library checks and a tiny OCI metadata fixture; verifier-image job is manual opt-in, no publishing |
| `.github/workflows/release.yml` | Manual candidate builds; publication is disabled until explicit release approval |
| `release/` | Image identity, dependency lock and redistribution/release gates |

## Obtain this standalone root

When working inside BugsBuddy, run from the workspace root:

```sh
node scripts/export-analysis-components.mjs
```

Copy `generated-artifacts/component-projects/runner/` to its own directory.
That export has independent pinned dependencies, its own `pnpm-lock.yaml`,
TypeScript configuration, compiled-package exports, tests and CI. It needs no
files from the BugsBuddy repository. The workspace continues using the same
canonical implementation, not a second maintained copy.

Generated archives are omitted, including the private Mac validation bundle
that embeds the broader CLI. Historical acceptance records are retained; the
integration-only bundle builder still requires the full BugsBuddy checkout.

The commands below run **from that exported project root**:

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm exec tsc --noEmit --strict --module NodeNext --moduleResolution NodeNext --target ES2022 tests/consumer.ts
```

Node 22+ and pnpm 10.26.1 are required. `pnpm test` builds ESM and declarations,
then tests the host library with an injected owned execution fixture. It is
**not** native verifier acceptance and never downloads an image.

## Build and test the actual image

Use a Docker-capable Linux host or Docker Desktop; these commands are not run
as part of the Replit preview:

```sh
docker build --platform linux/amd64 -t bugsbuddy-runner:acceptance kani-worker
image_id="$(docker image inspect bugsbuddy-runner:acceptance --format '{{.Id}}')"
pnpm test:container "$image_id"
```

The local tag is not a Docker Hub destination. Acceptance uses the exact local
image ID, with no implicit pull or retries. It checks the pinned version,
offline build/test, automatic native pass/failure evidence, compile rejection,
actual isolation and timeout cleanup using owned fixtures. Receipts are written
under ignored `generated-artifacts/`. C/C++ image acceptance is separate.

Native amd64 is supported. Apple Silicon needs amd64 emulation; native arm64
is not claimed. A bare `docker run` does **not** apply the host library's safety
settings. Do not mount Docker's socket or host credentials into the worker.

## Check an explicitly granted local source snapshot

After installing/building an approved image and preparing an immutable Cargo
source snapshot (including offline vendored dependencies when needed):

```sh
node examples/check.mjs /absolute/path/to/source "$image_id"
```

The example prints the original response as JSON: exit 0 for completed checks
without a failed native property, 1 when native failed-property evidence is
present, and 2 for incomplete execution or setup errors. A failed property still
needs specification and root-cause review; it is not automatically a confirmed
repository vulnerability.

The public API accepts source **handles**, never client-supplied host paths,
shell commands or Docker flags. The host application must authorize the source
and installed image. It is a local library, not a hosted multi-tenant API server.
See `docs/PROTOCOL.md` for inputs, evidence and deadline behavior.

## Release separately from BugsBuddy

The Docker image and host package have different release identities, but stay
in this project so their protocol, runtime assumptions and acceptance fixtures
can be checked together. The AI engine/CLI and hosted service remain outside.
Legacy `internal/*` exports are compatibility-only, not public remote commands.

Nothing publishes automatically. Real-image acceptance, license/NOTICE review,
SBOM, security findings, provenance and explicit destination/release approval
remain mandatory. See `release/README.md`.
