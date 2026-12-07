# Hardened local image adoption

The owner approved adopting the Linux-validated hardened candidates as local
defaults. The shared runner configuration selects them for CLI, setup, doctor,
and hosted execution. Explicit per-tool overrides retain precedence.

| Worker | Default local tag | Validated installed image ID |
| --- | --- | --- |
| Rust | `bugsbuddy/kani-worker:security-20261206` | `sha256:c4a2b524390080f79ee7baae733cdb3d03ac89d1c9b03ce808546f04a8153089` |
| C/C++ | `bugsbuddy/cbmc-worker:security-20261206` | `sha256:fff03a1d162cf01806bc25ad3957563a0f5f16f4a3e2f6258672ea26038b0cfa` |

These are installed image IDs, not registry digests. Images on other machines
must be built explicitly through setup. No startup/request builds, implicit
pulls, publication or production rollout are authorized by this adoption.

## Retained rollback images

The previous local tags and images were not replaced or removed:

| Worker | Previous local tag | Retained installed image ID |
| --- | --- | --- |
| Rust | `bugsbuddy/kani-worker:local-0.68.0` | `sha256:7b20fcb50bc9c74d4b12ba8e092f5b14df313b8dd51a5b0907dacf82e1810b38` |
| C/C++ | `bugsbuddy/cbmc-worker:local-6.10.0` | `sha256:909a53c5c8fefd622ec34426008a0babd3931475e8efeab899435d020e43e3f7` |

To roll back where those images remain installed, set `KANI_WORKER_IMAGE` and
`CBMC_WORKER_IMAGE` to the corresponding retained exact IDs before starting
either the CLI or hosted process, and restart the service. Do not prune them.

## Security and platform limits remain

Local adoption is not a risk waiver or security clearance. The original scan
[receipt](receipt.json) remains unchanged as historical evidence: its
`workingLocalTagsChanged: false` records the hardening pass, before adoption.
Remaining advisories, supplemental binary inventory/review, licensing,
provenance and independent release approval remain outstanding.

Fresh owner-run Mac acceptance passed for these hardened sources on the
recorded Apple Silicon host. See [the reviewed results](MAC-ACCEPTANCE.md).
The original earlier Mac receipts remain separate and unchanged. This is
fixture acceptance of the recorded builds, not universal Mac certification
or security clearance.
