# Local Docker validation — 2026-12-06

**Owned Kani acceptance passed. Publication remains blocked.**

## Identity and scope

- Image: `sha256:dd63b2692f5f545ec0c0f95be613a5753b13e317099c081ed3a40a316703c013`.
- Docker client/server 27.5.1, Linux amd64; local build reused cached layers.
  This is evidence of running the built image, not a cold or reproducible build.
- Kani 0.68.0, bundled CBMC **6.11.0**, effective Rust
  `1.100.0-nightly (8925ea358 2026-08-20)`, Cargo 1.100.0-nightly.
  The separately packaged C/C++ worker was not tested here.
- The base resolved to
  `rust:1.85-bookworm@sha256:e51d0265072d2d9d5d320f6a44dde6b9ef13653b035098febd68cce8fa7c0bc4`.
  The Dockerfile still uses a tag; this is not a digest-pinned release recipe.
- Only the three owned fixtures were executed. No external repository creation,
  public-crate batch, model call, upload of customer sources, registry push,
  package publication or automatic acceptance retry took place.

The independent exported runner used its own frozen lockfile and compiled public
entry. After strengthening receipt retention and assertions, the final opt-in
wrapper run used the exact installed local image ID above. Earlier successful
runs are not substituted for the final result.

## Retained checks

| Check | Result |
| --- | --- |
| Standalone build and host tests | 13 passed; includes two offline wrapper regression tests |
| Strict NodeNext declaration consumer | Passed |
| Public compiled ESM import | Passed without a TypeScript loader |
| Installed Kani version | 0.68.0 |
| Owned offline Cargo build and test | Both completed with exit 0; neither claimed a verification verdict |
| Owned identity verification | Native `verified` result; complete execution |
| Owned arithmetic failure | Native `divide.assertion.1`, “attempt to divide by zero”; exit 1 |
| Deliberate compiler rejection | E0308, exit 101, no bug checks |
| Isolation | UID 1000, no effective capabilities, no-new-privileges, read-only source/root, no external route |
| Resource configuration | 2 CPUs, 4 GiB memory/swap ceiling, 256 PIDs, 128 MiB noexec temporary filesystem, 2 GiB executable workspace |
| Timeout cleanup | Observed the sleeping container running, then confirmed timeout removed it before fallback cleanup |
| Final cleanup and source preservation | Every recorded container absent; every staged fixture file hash unchanged, no extra files |

All native operations reported `evidenceIncomplete: false`. The supplementary
counterexample display is **partial**, with no recovered input list; successful
failure detection does not imply a complete replayable trace. Raw output and
its provenance labels are preserved without inventing inputs.

## Image security review

Syft 1.24.0 produced an SPDX 2.3 inventory of 419 entries, including 416 Debian
packages. Its default catalog did **not** identify Kani, bundled CBMC/Kissat or
the effective nightly toolchain. Forty-four entries reported `NOASSERTION`
licenses. The observed toolchain/notice inventory supplements this initial
catalog; it is not a completed image inventory or legal sign-off.

Trivy 0.61.1 scanned the exact local image with its vulnerability database
updated at 2026-12-06T13:05:18Z. It reported these **package/advisory occurrences**,
not independently confirmed exploits:

| Severity | Occurrences |
| --- | ---: |
| Critical | 231 |
| High | 2,780 |
| Medium | 8,451 |
| Low | 3,121 |
| Unknown | 365 |

There were 9,597 distinct advisory IDs across those occurrences. Multiple
packages can repeat the same advisory. Fix versions were reported for 209
critical and 2,133 high occurrences; no fixes or risk exceptions were applied.
Scanner success exit 0 means the scan completed, **not** that the image is safe.

Examples needing triage:

- ImageMagick `8:6.9.11.60+dfsg-1.6+deb12u2`: critical CVE-2025-53014 and
  CVE-2025-53101; scanner-listed fix `8:6.9.11.60+dfsg-1.6+deb12u4`.
- apt 2.6.1: high CVE-2026-109518; scanner-listed fix 2.6.2.
- curl `7.88.1-10+deb12u12`: high CVE-2026-5773; scanner-listed fix
  `7.88.1-10+deb12u15`.

The full build-oriented Rust base contains tools not needed for verification,
including ImageMagick. Review removing build-only packages and rebuilding a
maintained base, then repeat owned acceptance and scans for the new image.
No-network execution reduces some exposure; it is not a blanket security
exception for untrusted local input. Empty Cargo advisory lists do not establish
security of downloaded verifier binaries or the nightly compiler.

The first Syft attempt exhausted the host's 5 GiB `/tmp`. An explicit second
scanner invocation used workspace scratch space and completed. Both logs are
retained. No runner sandbox mount, resource limit or network policy was relaxed.

## Redistribution review

The actual image's Kani `license-notes.txt` identifies Apache-2.0 OR MIT for Kani
and Rust (with additional Rust notices), BSD-4-Clause for CBMC with its required
acknowledgement, and additional Python/Rust dependency licenses. The copied
AutoHarness source retains its Kani contributor copyright and
`Apache-2.0 OR MIT` SPDX header.

The image also retains Debian copyright files and Rust/Cargo notice documents
for both the base 1.85.1 and nightly toolchains. jq's Debian copyright record
includes MIT, documentation CC-BY-3.0 and packaging GPL-2.0+ entries; package
expressions must not be interpreted as relicensing the entire combined image.
The SBOM contains GPL/LGPL and other component obligations requiring review.

This initial review is **not** a complete redistribution bundle. Before any
publication proposal, resolve the incomplete bundled-tool inventory (including
Kissat), preserve applicable license texts/acknowledgements and any required
source provision, and obtain the owner's wrapper license, ownership, destination
and exact release approvals. No license or security waiver was chosen here.

## Evidence and retrieval

Small committed receipts:

- [Machine-readable receipt](receipt.json), including source hashes, native
  verdicts, actual timeout container configuration and private archive identity.
- [Final native TAP](container-acceptance.tap): eight subtests plus their parent,
  nine Node test results total; no skips or failures.
- [Offline build/test output](offline-checks.txt).
- [Local image build output](image-build.txt).
- [Observed toolchain and notice paths](toolchain-notice-inventory.txt).

The full 11,438,371-byte gzip archive was retained in **private App Storage**;
downloading its recorded generation reproduced the archive's SHA-256.
Its logical object path and generation are in `receipt.json`; the path is
relative to the configured private storage directory, not a public URL or an
endpoint served by the finding-source API. Retrieve it through an authorized
App Storage client by appending the part after `/objects/` to that private
directory. Verify SHA-256 before extraction:

```text
21a285f4d6873f546d3490ee23258cc1e8cd57a700e8b6eaaa0386262db4dda8
```

The archive contains raw command captures, native results, source-before/after
hashes, final and initial TAP, Docker/image/version receipts, both scanner logs,
full SPDX JSON, full Trivy JSON and database identity, extracted redistribution
notices, the exact standalone source snapshot and `SHA256SUMS`. Large scan
outputs and binaries were not added to Git.

Retained/manual/scoped integration paths, C/C++ compatibility, arm64 emulation,
cold builds, signed provenance and approved registry identities remain outside
this focused Kani validation. Nothing here approves publication or adoption as
an approved release.
