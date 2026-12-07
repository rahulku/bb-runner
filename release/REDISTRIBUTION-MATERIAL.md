# Preparing redistribution material

These optional evidence tools prepare documents and sources. They do not build
or execute images, change publication approvals, or constitute legal clearance.
The host runner library does not require Python; these standalone material
tools require Python 3.11+ and the existing Node/smol-toml collector environment.

The command examples below use the BugsBuddy workspace layout. In a standalone
`bb-runner` checkout, omit `lib/native-runner/` from script/test paths and use
`pnpm exec node` in place of `pnpm --filter @workspace/native-runner exec node`.
Supply the retained evidence directories explicitly; they are deliberately not
included in Git. For assembly, the standalone-source argument must identify
the exact tested candidate checkout, not a later checkout containing new tools.

## Exact candidate, not an older local image

Download both the full `runner-candidate` artifact and its recorded artifact
SHA-256 from the successful owner-approved GitHub run. Verify the ZIP digest
before invoking the tools. Keep downloaded/generated material under
`generated-artifacts/`, excluded from Git and deployment.

```sh
python lib/native-runner/scripts/collect-candidate-material.py \
  generated-artifacts/runner-release-review/candidate-0.1.0.zip \
  generated-artifacts/runner-redistribution-candidate \
  --reference-payload \
  lib/native-runner/release/security-hardening/release-review/copied-components.json
```

The output must be a new directory. The collector verifies the embedded
`SHA256SUMS`, OCI blob hashes, nested runtime identity and installed filesystem
configuration. It reads image layers as data, applies whiteouts, and never
creates archived links or executes binaries. Referenced copied-file hashes
can be compared with the historical review; mismatches are retained rather
than silently inherited as acceptance.

## Notices and source records

The existing collectors retain checksum-verified registry archives and pinned
upstream notices. They now recognize REUSE license directories and license
terms stored in `AUTHORS`. A full text is still required; a link or SPDX label
is not silently promoted to a complete project notice.

```sh
pnpm --filter @workspace/native-runner exec node scripts/collect-cargo-notices.mjs \
  /absolute/path/to/generated-artifacts/runner-release-review
pnpm --filter @workspace/native-runner exec node scripts/fill-missing-cargo-notices.mjs \
  /absolute/path/to/generated-artifacts/runner-release-review
python lib/native-runner/scripts/collect-os-sources.py \
  generated-artifacts/runner-redistribution-candidate/candidate-material.json \
  generated-artifacts/runner-redistribution-candidate/os-sources
python lib/native-runner/scripts/collect-pinned-runner-sources.py \
  generated-artifacts/runner-redistribution-candidate/pinned-sources
python lib/native-runner/scripts/collect-bundled-client-sources.py \
  generated-artifacts/runner-redistribution-candidate/pinned-sources \
  generated-artifacts/runner-redistribution-candidate/bundled-client-sources \
  generated-artifacts/runner-release-review/kani/versions.txt
python lib/native-runner/scripts/cargo-notice-reachability.py \
  generated-artifacts/runner-release-review \
  generated-artifacts/runner-redistribution-candidate \
  generated-artifacts/runner-redistribution-candidate/platform-reachability.json
```

The source-binding override for a crate without packaged VCS metadata is usable
only after **every original packaged file** matches the pinned upstream Git
tree. The registry-generated `Cargo.toml` is omitted and `Cargo.toml.orig` is
compared against the upstream manifest. Merely finding a license on today's
default branch is insufficient.

The Linux reachability calculation retains all features, dev/build edges and
unknown platform conditions. Only false platform edges justify exclusions.
Each lockfile must match its pinned source archive; the CLI lockfile comes
from the actual image. This is not a reconstructed binary link graph.

Vendor OS collection retains exact source-version descriptors and every
descriptor-listed source file, including packaging/patch material, checking
sizes and SHA-256 values. It explicitly does not claim OpenPGP signature
verification, reproducible builds or a completed public source offer.

## Reference-license disclosure

`fs_at` declares Apache-2.0 in its verified source but does not ship a separate
project license/NOTICE file at the pinned commit. Preserve that declaration and
the full source, alongside an unmodified official Apache 2.0 reference text and
its URL/hash receipt. Do not invent a copyright notice or describe this as a
retrieved project-authored license file.

The assembly expects `reference-licenses/Apache-2.0.txt` and `reference.json`
with `url`, `sha256`, `appliesTo` and `basis` fields. This remains an explicit
distributor-review disclosure.

## Assemble and inspect

```sh
python lib/native-runner/scripts/build-redistribution-material.py \
  generated-artifacts/runner-redistribution-candidate \
  generated-artifacts/runner-release-review \
  generated-artifacts/component-projects/runner \
  generated-artifacts/bugsbuddy-runner-redistribution-0.1.0
```

The assembler verifies the standalone source fingerprint, source/archive and
notice hashes, requires all OS source collections to succeed, and rejects
unexplained selected-crate notice gaps. It emits separate notice/source
archives, internal checksum manifests and archive receipts. The exact tested
runner source is separate from the newer collection tools.

The pinned Cargo source and native dependency crates improve coverage of
libraries absent from the OS inventory, including the actual vendored libgit2
source. Native crate sources/notices are retained separately and do not silently
change the three-lockfile platform analysis. Complete linker/feature flags and
downstream-patch/relinking sufficiency are still not certified.
The retained runtime reports libgit2 1.9.6 and `sys:0.21.0`. That printed field
actually comes from the **git2** crate, not libgit2-sys. The pinned Cargo lock
selects git2 0.21.0 and libgit2-sys 0.18.7+1.9.6: these observations agree.
The earlier wrapper-mismatch claim compared different packages and is withdrawn;
see [the source-level clarification](redistribution-material/CARGO-VERSION-CLARIFICATION.md).
Version agreement still does not prove complete binary composition or build flags.

Review `BUNDLE-STATUS.json`, platform exclusions and source-composition
limitations. Before distributing binaries, establish durable public notice and
source delivery and any necessary static-library/relinking obligations. The
BSD-4-Clause acknowledgement is included; advertising requirements and upstream
copyrights remain intact. Security acceptance is separate.

Do not set `redistribution.reviewed`, `enabled` or any other approval field merely
because these commands completed. The seven-day CI artifact retention is not a
public source-delivery mechanism. Preparing material changes the full-project
fingerprint; future publication runs require their own exact candidate review.

## Offline regressions

```sh
pnpm --filter @workspace/native-runner test
python -m unittest discover -s lib/native-runner/tests -p 'test_*.py'
```
