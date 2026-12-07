# Hardened-source Apple Silicon acceptance

The owner executed the fresh private bundle on their local Mac and returned
the receipts. Independent workspace checks matched the exact supplied bundle,
current Dockerfile/entrypoint fingerprints, owned fixture hashes, native
counterexamples, build exports and Docker audit. No uploaded code was executed.

The run completed from `2026-12-07T01:49:37.925Z` to
`2026-12-07T01:51:41.703Z` (December 6 in America/Los_Angeles).
Build output includes cached steps; this is not a first-install timing claim.

## Recorded environment and identities

- Apple Silicon `darwin/arm64`, macOS `26.6`, Node.js `v26.13.1`.
- Local Docker Engine `29.9.3`, `linux/arm64`, executing `linux/amd64` images
  under emulation; 10 CPUs and about 7.75 GiB memory.
- Bundle fingerprint:
  `98997c0cfe65d303e9ed4dd4292f1f09c2fad6ec2afd478a9674fca857ea3279`.
- Returned archive SHA-256:
  `a78ddc62fa00d12d24d4377013e099f1a785b9a01fa68f410a328286309b8992`.

| Worker | Docker-reported installed image ID | Source fingerprint |
| --- | --- | --- |
| Rust | `sha256:b6ec31b43b5a48fb82eb49abd0b64224ef2f6539723eded471e64f0221a2c009` | `f8c999ebd2aef5ff160b91a24ac0b4d58cfbb9738c9396a5e7d9d4e20eccdebe` |
| C/C++ | `sha256:f271690f5878e87e44c13cf910637b3199b309ec2676d79cd9360f2538b4d7aa` | `c748cd07a47ef1ea99d494dd891f60b6c1734afecf546127b9111d24a9c204a8` |

Both used dedicated `mac-acceptance-98997c0cfe65` local tags. These are locally
built image identities, not registry digests or bit-identical Linux scan
targets. The worker sources match the adopted hardened sources; the Mac-built
images themselves have not received a separate vulnerability scan.

## Verified results

- Both explicit worker builds succeeded; build exports matched installed IDs.
- The actual packaged CLI doctor passed under emulation. An intentionally
  missing image returned exit 2 and was not silently replaced.
- All 16 offline policy/deadline checks passed.
- Compatibility: 6 TAP tests passed (parent plus 5 subtests), covering manual
  and scoped Rust, C/C++, and the expected mixed-harness isolation refusal.
- Native container acceptance: 10 TAP tests passed (parent plus 9 subtests),
  including verification success, a genuine native failure with a
  counterexample, compiler-error classification, isolation and cleanup.
- The inherited allocation passed `59999` ms to Docker instead of granting a
  new five-minute clock. An expired parent launched nothing.
- All fixture source hashes were unchanged, and cleanup inspections confirmed
  that every recorded test container was gone.
- The audit recorded 2 explicit builds and 16 worker launches. All launches
  used `--pull=never` and `--network=none`; no pull or rejected command occurred.
- No public crates, AI calls, account connection or service uploads were run.

The reviewed, user-home-redacted evidence is retained separately in
[`../mac-acceptance/evidence-98997c0cfe65/`](../mac-acceptance/evidence-98997c0cfe65/).
Historical pre-hardening evidence was not replaced.

This establishes owner-run fixture acceptance for these builds on this host,
not signed attestation, universal platform support, production approval,
publication permission or resolution of outstanding security advisories.
The earlier security receipt remains an unchanged historical snapshot.
