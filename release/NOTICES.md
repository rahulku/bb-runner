# Third-party redistribution review

BugsBuddy-owned native-runner code is MIT-licensed by the owner's choice.
This does not relicense any third-party component below; see `../LICENSE-SCOPE.md`.

The built-image [security and license review](security-hardening/release-review/README.md)
now retains exact copied-file hashes, all installed notice material, the actual
Node runtime graph, and conservative Rust source/notice inventories.
**Redistribution is not cleared:** the review explicitly lists unresolved
notice/provenance/source-delivery requirements and a bundled-client advisory.
Do not treat the collected sidecar as a completed corresponding-source offer.

## Newly assembled candidate material

The successful CI candidate now has a separate notice/source material bundle;
see [collection and review instructions](REDISTRIBUTION-MATERIAL.md) and
[the retained bundle receipt](redistribution-material/receipt.json).
This supersedes the earlier *collection gaps*, not the historical image review
or the requirement for distributor approval and durable source delivery.

All 168 distinct OS source-package versions were collected with descriptor
size/SHA-256 checks. Of the earlier 27 Rust notice gaps, nine now have actual
retained notices, 17 are outside the conservative Linux lock-graph reachability,
and one (`fs_at`) has its pinned source and the official Apache reference text
with an explicit missing-project-notice disclosure.

The assembled material remains **for review, not an approved source offer**.
Exact static-library composition, any relinking requirements, durable public
delivery and security acceptance must not be inferred from successful collection.
Seven native-client source crates and the pinned Cargo source were also retained.
The earlier Cargo wrapper-mismatch claim was a comparison error: the printed
`sys:0.21.0` is git2's package version, which matches the Cargo source lock.
The separate libgit2-sys package is 0.18.7+1.9.6 and the native version is 1.9.6.
See [the clarification](redistribution-material/CARGO-VERSION-CLARIFICATION.md).
This resolves that specific mismatch, not complete binary/source correspondence.

This is a review inventory, not a relicensing notice or a completed image SBOM.
The wrapper's MIT license is approved. Do not publish before the owning team
reviews all upstream obligations in the **built** image and approves the exact
release and destination.

| Component | Identity source | Required review |
| --- | --- | --- |
| Debian runtime; Rust builder | `kani-worker/Dockerfile` | Distinguish runtime package notices from the build-only Rust base |
| Rust nightly | `nightly-2026-08-21` | Compiler/library source, bundled LLVM and component notices |
| Kani verifier | `0.68.0` | Kani license, downloaded verifier bundle and bundled solver notices |
| AutoHarness generator | `image-release.json` revision | Preserve copyright/license for copied compiler source |
| jq and OS dependencies | Built image package database | Installed package versions/licenses and security findings |
| CBMC compatibility image | `cbmc-worker/Dockerfile` | Upstream binary, solver, compiler and OS redistribution obligations |
| Node host dependencies | Exported `source-dependencies.json` and install lockfiles | Preserve package LICENSE/NOTICE files and transitive dependencies |

## Required acknowledgements and source obligations

The exact CBMC source licenses for both installed verifier versions retain a
BSD-4-Clause advertising acknowledgement. This is a redistribution/marketing
requirement to review, not permission to imply endorsement:

> This product includes software developed by Daniel Kroening,
> Edmund Clarke,
> Computer Science Department, University of Oxford
> Computer Science Department, Carnegie Mellon University

Kani and the copied AutoHarness source retain their upstream Apache-2.0 OR MIT
terms. Kissat and CaDiCaL notices are collected separately: the brief Kani notice
file is not a complete solver license bundle. Rust/compiler/Cargo third-party
copyright inventories are preserved from the installed distribution.

OS package copyright texts include GPL/LGPL obligations. Collecting those texts
does not by itself supply the corresponding source, relinking material where
required, or an approved source-delivery mechanism. The eventual distributor
must establish those obligations for the exact binaries before publication.

The Node runtime inventory contains ten packages. Nine ship notice texts; the
missing `@nodable/entities@3.1.0` text was retrieved from the exact source commit
recorded by its npm metadata. This supplement must accompany redistribution.
Do not invent copyright holders or silently replace missing notices with an
SPDX identifier.

The source export pins direct Node dependencies to the installed versions. Its
dependency inventory is **not** a full image SBOM or approval of third-party terms.
Image digests, complete notices, SBOM, scan results and provenance must accompany
the exact approved image, not a mutable development tag.
