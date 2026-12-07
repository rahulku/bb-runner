# Runner security and redistribution review

**Result: critical applicability review completed; release requirements are
not yet fully satisfied.** Local use remains the owner's approved choice.
No image, existing acceptance receipt, raw scanner result or suppression list
was changed. No package or image was published.

## Owner's subsequent direction

The owner also selected **MIT for BugsBuddy-owned runner code**. That licensing
decision is now resolved; the older machine-readable assessment below remains a
historical snapshot. Third-party notice/source obligations, destination and
exact publication approval are not waived.

The owner chose to skip the additional patched, source-traceable candidate and
proceed toward release of the adopted images. Additional patching is therefore
deferred, not silently required as the next step. This does not change the
technical findings below, establish security clearance, or complete outstanding
license/source-distribution requirements. The recorded machine-readable review
remains the unchanged assessment made before that direction. Exact publication
identity and approval remain separate.

## What was established

| Area | Result |
| --- | --- |
| Original critical scanner occurrences | All 35 reviewed with package-specific evidence; original counts remain 5 Rust and 30 C/C++ |
| Kernel reports | 33 occurrences concern kernel implementation code absent from the installed headers-only packages |
| MiniZip reports | 2 occurrences concern code Debian explicitly does not build into these bookworm zlib binary packages; package and symbol evidence agree |
| Copied tool payload | 289 regular files hashed, including verifier/solver/compiler libraries, support files and copied source; not 289 distinct tools |
| OS inventory | 162 Rust-image and 134 C/C++-image packages recorded |
| Installed notice material | 477 files collected across the images; some C/C++ material is historical upstream notice material, not evidence those packages execute |
| Node production graph | 10 packages inventoried; all shipped texts retained, one missing text supplemented from pinned upstream source |
| Rust source inventory | 534 exact registry source archives downloaded and checked against lockfile SHA-256 values |
| Rust notice collection | 495 packages supplied texts; 12 more supplemented from pinned VCS source; 27 still lack a full notice text or demonstrated exclusion |

These Rust counts deliberately include optional, development and other-platform
dependencies from three lockfiles. They do **not** establish that 27 affected
packages ship in the Linux executable, nor that all 534 are linked. The
additional Git dependency's pinned Apache/MIT texts are also retained.

### Critical report dispositions are narrowly scoped

The headers packages contain `.h` files and documentation, not the vulnerable
network/storage/kernel implementations described in all 33 retained CVE records.
This does **not** assess the Docker host or Docker Desktop VM kernel.

For CVE-2023-45853, Debian explicitly records that contrib/minizip is not built
in these bookworm zlib packages. No MiniZip package or vulnerable MiniZip symbol
was found in installed shared/static libz. This does not clear arbitrary
statically bundled libraries elsewhere.

See [all individual statements and evidence hashes](critical-applicability.json).
No scanner ignore file was added. Future package/image changes require a new
review; the tests reject missing proof or unrelated CVEs.

## Newly identified bundled-client issue

Cargo reports:

- Cargo `1.100.0-nightly`, commit
  `514c56dd7321eecbfdcf9b6479519cf4edfab906`.
- OpenSSL `3.6.3`, libcurl `8.21.0-DEV`, libgit2 `1.9.6`.

Those libraries are not represented by the OS package inventory; the Cargo
dynamic-library probe does not show a dynamically loaded OpenSSL/libcurl.
The [OpenSSL September advisory](https://openssl-library.org/news/secadv/20260929.txt)
includes fixes after 3.6.3. In particular, **CVE-2026-35189 (Low)** concerns
memory growth while processing a peer's certificate in a normal TLS handshake;
the upstream 3.6 fixed version is **3.6.5**.

This is an affected library version with unresolved feature-level reachability,
not a demonstrated Cargo exploit. It matters because explicitly consented Cargo
dependency preparation can use TLS. Offline verification is not a blanket
justification for ignoring the online preparation path.

No attempt was made to replace Cargo/OpenSSL, switch Rust/Kani versions or
invalidate the just-accepted images during this review. A corrected, separate
candidate needs its own evidence and subsequent platform acceptance.

A supplemental source-lock scan reported one Low match for `scanner@0.0.0`.
That is a Kani workspace package without a registry source; correspondence to
the advisory's different registry project is unestablished. It is retained,
not presented as a confirmed binary vulnerability.

## Remaining release requirements

1. Preserve and disclose the bundled-client advisory and unresolved
   feature-level applicability. The owner deferred additional patching; this is
   not a technical finding that the affected version is fixed or unreachable.
   Establish exact static dependency/build composition for redistribution
   obligations rather than relying on package names.
2. Obtain remaining complete notice texts, or demonstrate which optional and
   other-platform packages are absent from each Linux binary.
3. Establish corresponding-source delivery and any other GPL/LGPL obligations
   for the exact redistributed OS binaries. The collected texts/source caches
   are not a complete source offer.
4. The owner approved MIT for BugsBuddy-owned runner code. Obtain the remaining
   destination and exact-release approval; third-party copyright is unchanged.

The BSD-4-Clause CBMC acknowledgement and other obligations are recorded in
[`../../NOTICES.md`](../../NOTICES.md). Review the advertising requirement before
public distribution; this report is not a legal opinion.

## Evidence and reproduction

- [Machine-readable review and blockers](review.json).
- [Copied tool payload hashes](copied-components.json).
- [Actual Node runtime dependencies and collected text paths](node-runtime.json).
- [Pinned upstream sources and snapshot hashes](upstream-sources.json).
- [Legal-review archive identity](notice-archive.json).

Full image notice archives, source snapshots, checksum-verified crate sources,
symbol/package evidence and collected full texts are retained under the ignored
`generated-artifacts/runner-release-review/` directory. They are not deployed,
uploaded, or included in Git. The compact review records above are retained in
Git. Do not delete the source/evidence cache until the final distributor has a
durable evidence/source-delivery location.

From the workspace root:

```sh
node lib/native-runner/scripts/collect-release-review.mjs
node lib/native-runner/scripts/collect-upstream-notices.mjs
node lib/native-runner/scripts/collect-cargo-notices.mjs
node lib/native-runner/scripts/fill-missing-cargo-notices.mjs
node lib/native-runner/scripts/review-critical-findings.mjs
# Recreate supplemental-lock-scan.json with Trivy using the retained database.
node lib/native-runner/scripts/finalize-release-review.mjs
pnpm --filter @workspace/native-runner test
```

The image collector uses exact installed IDs, no pulls, no network, read-only
roots, resource limits and disposable scratch. Upstream collection downloads
public notice/source data only, verifies registry checksums and executes none
of the downloaded code. It does not make AI calls or analyze public crates.
