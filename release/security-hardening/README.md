# Runner image hardening — 2026-12-06

**Latest review:** All 35 original critical scanner occurrences now have
package-specific applicability statements. The [security and notice review](release-review/README.md)
also identifies a bundled Cargo/OpenSSL issue and remaining redistribution
requirements; publication is still blocked. The original scan below remains
unchanged as historical evidence.

**Patched Linux candidates passed owned acceptance. Publication remains blocked;
the existing working local tags were not changed.**

## Comparable scan results

Both original images and both final candidates were scanned with Trivy 0.61.1,
using the same isolated database updated at `2026-12-06T18:54:25.887265023Z`.
Database updates were disabled after the initial download. No unfixed advisories
were excluded, and no suppressions or risk exceptions were accepted.

Counts are **package/advisory occurrences**, not confirmed exploits or counts
of independently exploitable bugs:

| Image | Severity | Original | Candidate |
| --- | --- | ---: | ---: |
| Rust | Critical | 231 | 5 |
| Rust | High | 2,782 | 338 |
| Rust | Medium | 8,448 | 1,893 |
| Rust | Low | 3,123 | 1,123 |
| Rust | Unknown | 354 | 13 |
| C/C++ | Critical | 113 | 30 |
| C/C++ | High | 1,686 | 378 |
| C/C++ | Medium | 3,220 | 1,129 |
| C/C++ | Low | 3,180 | 773 |
| C/C++ | Unknown | 0 | 0 |

The baseline was rescanned rather than compared with older counts from another
database snapshot. No remaining occurrence lists a fixed version in this
database. That is not evidence of safety or a security exception.

| Image | Original bytes | Candidate bytes |
| --- | ---: | ---: |
| Rust | 2,655,985,880 | 1,577,024,164 |
| C/C++ | 617,020,513 | 367,393,482 |

Exact local image IDs, source fingerprints, SBOM and raw-report checksums are
recorded in [receipt.json](receipt.json). They are not registry digests.

## Changes

- The Rust buildpack image is now only a builder. Its unused stable compiler,
  registry source cache, ImageMagick and unrelated development packages do not
  enter the runtime image.
- The Rust runtime uses a digest-pinned Debian Bookworm slim base with available
  package security updates. Its retained nightly compiler, Kani bundle, bundled
  solvers and AutoHarness source are unchanged. Compiler/linker support,
  common build-script headers, Git, certificates and jq remain available.
- The Rust CLI's locked dependency inventory is retained separately for
  scanning; removing its build cache must not hide that inventory.
- The C/C++ runtime uses a digest-pinned Ubuntu 24.04 base, matching the upstream
  binaries' ABI, with current package updates. Only the four used native tools
  are copied from the pinned upstream image. Upstream notice material is kept
  separately; old OS package metadata is not copied into the new package database.
- No runner isolation flags, native verdict parsing, engine versions, uploads,
  AI stages or global analysis deadlines were changed.
- An initial Rust candidate failed because Rustup's installed update metadata
  was missing. The final image retains it and passed the same read-only checks;
  no writable-root or network workaround was introduced. Setting payload
  permissions in the builder also avoids duplicating it in a runtime layer.

Base digests pin the starting images, not the contents of live package mirrors.
These are security-updated local builds, not a claim of reproducible or signed
release builds. The old compiler/bootstrap base remains a build-supply-chain
review item even though its unnecessary packages are absent from runtime.

## Remaining critical/high findings

- **Rust:** three critical occurrences are attached to `linux-libc-dev`
  `6.1.192-3`; two are CVE-2023-45853 attached to `zlib1g` and `zlib1g-dev`
  `1:1.2.13.dfsg-1+deb12u1`. The scanner marks the zlib occurrences
  `will_not_fix`. No fixed version is listed for these five occurrences.
  Linux headers account for 249 critical/high occurrences in total. The
  remaining high reports include Git's Kerberos/network dependencies and
  other retained system libraries; they have not been waived.
- **C/C++:** all 30 critical and 378 high occurrences are attached to
  `linux-libc-dev` `6.8.0-155.155`. Inventory shows headers/documentation, not
  an installed kernel image or kernel modules. Do not equate these reports
  with a vulnerable kernel running inside the image, or remove required
  compiler headers solely to reduce a scanner count.
- No `minizip` or `libminizip1` package was found in either candidate. This
  is useful context for reviewing the source-package zlib advisory, **not**
  a claim that all bundled binaries have been proven unaffected.
- Resolve applicability with vendor evidence and actual shipped code before
  proposing any not-affected determination or accepted exception. The host's
  kernel and Docker security need their own review.

Syft 1.24.0 generated fresh SPDX inventories (163 Rust entries, 135 C/C++
entries). It still does not fully identify the copied verifier/compiler/solver
bundles. The retained CLI Cargo.lock adds one Cargo advisory target with zero
reported advisories; it does **not** inventory the downloaded Kani, CBMC,
Kissat or nightly binaries. Supplemental binary inventory, upstream security
review, complete licensing and source/build provenance remain release gates.

## Acceptance

Final candidate results on Linux amd64:

- 21 offline runner tests passed, including image-recipe and scan-summary checks.
- Scoped/manual Rust and C/C++ compatibility passed: five subtests plus parent.
- Real Kani acceptance passed: nine subtests plus parent. This includes native
  success, retained divide-by-zero failure, compiler-error classification,
  non-root/read-only/offline isolation, timeout cleanup, source immutability
  and inherited deadline handling.
- All 11 component-boundary checks and full workspace TypeScript checks passed.
- API restarted cleanly and `/api/healthz` returned `{"status":"ok"}`.

Only owned fixtures ran. There were no public-crate reruns, model calls,
customer-source uploads, registry pushes or publication.

**Update:** The owner subsequently ran the fresh hardened-source bundle
successfully on Apple Silicon. [Reviewed Mac acceptance](MAC-ACCEPTANCE.md)
records the exact builds and checks. Remaining security and release limitations
are unchanged. The following paragraph describes the initial hardening state.

Prior Apple Silicon receipts and the existing private Mac bundle apply to the
**pre-hardening source fingerprints only**. These changed images need a fresh
Mac handoff and owner-run acceptance before claiming that support for them.
Current CLI doctor text makes that distinction explicit.

## Evidence and operating state

Raw Trivy JSON, full outstanding findings, inspected image identities, database
identity/hash, SPDX inventories, package/triage inventories, build logs and
native/test receipts are retained under the workspace's ignored
`generated-artifacts/runner-security/reports/` directory. Large generated files
are not in Git or deployment payloads; the compact receipt here is tracked.
The directory also preserves the initial failed candidate's evidence.

To regenerate the comparison from those raw files:

```sh
node lib/native-runner/scripts/summarize-image-scans.mjs generated-artifacts/runner-security/reports
```

Candidates have dedicated local tags:
`bugsbuddy/kani-worker:security-20261206` and
`bugsbuddy/cbmc-worker:security-20261206`.
They were tested through exact installed image IDs, not mutable tag assumptions.
The owner subsequently approved these hardened tags as the shared CLI/service
local defaults. See [the adoption record](LOCAL-ADOPTION.md) for exact installed
identities and rollback instructions. Existing `local-*` tags and rollback
images were left intact. An explicit
subsequent setup, or the existing post-merge setup, builds the updated source
recipes at the configured local destinations; no service startup/request builds
or pulls were introduced. Do not mistake this local validation for a production
rollout, registry availability or independent release approval.
