# Native runner handoff

## Completion status

The runner extraction is complete for **local use and private source handoff**.
It is not a published Docker Hub image or npm release.

A manual, candidate-first [Docker Hub release workflow](DOCKERHUB.md) is
prepared. Its committed publication approval remains disabled.

| Area | Status |
| --- | --- |
| Project boundary | Verifier image recipes and host execution library live together; AI analysis, CLI product logic and hosted service remain separate |
| Shared implementation | BugsBuddy's CLI and hosted adapters use the same canonical runner library and image selection |
| License | MIT for BugsBuddy-owned runner code; upstream terms remain unchanged |
| Independent project | Export includes a pinned install lock, ESM build, TypeScript declarations, tests and non-publishing CI |
| Container safeguards | Applied by the host library, not by a bare `docker run` |
| Time limit | Execution inherits the caller's remaining analysis deadline; it does not start a fresh five-minute budget |
| Native validation | Linux acceptance and owner-returned Apple Silicon acceptance retained for the adopted sources |
| Public distribution | Not approved or completed; requirements below remain open |

The runner is a local execution library for a trusted host application, not an
internet-facing sandbox service. The host must authorize source handles and
image selection. Never expose the Docker socket to untrusted callers.

## Prepare and verify the standalone project

From the BugsBuddy workspace:

```sh
node scripts/export-analysis-components.mjs
```

The runner project is `generated-artifacts/component-projects/runner/`.
Copy that directory, without `node_modules` or generated build outputs, to a
separate directory or private repository. It needs no service checkout, login,
database, App Storage configuration or AI credential.

From that independent directory, with Node 22+ and pnpm 10.26.1:

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm exec tsc --noEmit --strict --module NodeNext \
  --moduleResolution NodeNext --target ES2022 tests/consumer.ts
node --input-type=module -e \
  'import {createRunner} from "@workspace/native-runner"; if (typeof createRunner !== "function") process.exit(1)'
```

Installation may access the package registry. These tests build the library and
use owned fixtures; they do not start Docker, analyze public crates, call AI,
upload reports or publish packages.

`source-manifest.json` records the source revision and license scope.
`source-dependencies.json` is a direct Node dependency inventory, not an image
SBOM. Keep the full `release/` directory with the handoff.

## Adopted local images and acceptance

The shared local defaults are:

- Rust: `bugsbuddy/kani-worker:security-20261206`
- C/C++: `bugsbuddy/cbmc-worker:security-20261206`

These are local tags, not proof that a Docker Hub repository exists.
Retain the previous local images for rollback. Follow
[local adoption and exact Linux image identities](security-hardening/LOCAL-ADOPTION.md)
and [the returned Mac acceptance record](security-hardening/MAC-ACCEPTANCE.md).
Mac builds have different image identities; Linux scan results are not scans
of the Mac-built images.

On a new Docker host, explicit setup is required; the hosted service never
builds or pulls an image when an analysis starts. See [setup, image overrides,
acceptance and rollback](README.md). A source export is not a saved Docker image.

## What remains before public image distribution

The owner chose to defer additional patching and use the adopted images.
Do not start another patching/rebuild cycle merely to finish this handoff.
That decision does not erase known findings or third-party obligations.

1. **Third-party redistribution:** complete missing notices or document which
   optional dependencies are excluded, and establish corresponding-source and
   other applicable GPL/LGPL delivery requirements for the exact shipped
   binaries. The existing notice-review archive is not a complete source offer.
2. **Security disclosure:** preserve raw scans and the scoped applicability
   review, including the bundled-client advisory and unresolved reachability.
   No claim that these images are vulnerability-free or security-certified is
   made.
3. **Release identity and owner approval:** select the external repository,
   public package name if needed, Docker Hub namespace and exact release.
   The current internal `@workspace/native-runner` name and `private: true`
   safeguard remain unchanged.
4. **Exact published artifact evidence:** attach the reviewed SBOM, notices,
   source/provenance and acceptance records to the approved artifact; record
   its registry digest after an approved push. Source hashes and local image
   IDs are not registry digests.

See the [security and redistribution review](security-hardening/release-review/README.md)
and [third-party notices](NOTICES.md). Historical review receipts remain dated
snapshots; later owner decisions are recorded separately, not silently applied
to old evidence.

No repository creation, package publication, registry push or production rollout
is authorized by this handoff.
