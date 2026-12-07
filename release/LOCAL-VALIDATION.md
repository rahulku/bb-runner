# Local standalone preparation checks

This is the original image's historical acceptance record. See
[security hardening](security-hardening/README.md) for the current recipes,
new candidate identities, comparable scans and remaining release gates.

Offline preparation and real-image acceptance are recorded separately below.
Neither establishes approval to publish.

## Earlier offline preparation

- Exported the source root and installed its own dependencies using its own
  frozen lockfile in a directory outside the BugsBuddy workspace.
- Built compiled ESM and declarations without any service credentials.
- Passed all 11 runner-only tests with owned injected execution fixtures,
  including a partly spent deadline, cleanup, native failure preservation and
  sanitized network preparation configurations.
- Verified public declaration consumption in strict TypeScript NodeNext mode.
- Created a local package archive, installed it in a separate empty consumer,
  and imported the public API without a TypeScript runtime loader.
- Confirmed the package's public and budget subpath entries share one clock.
- Confirmed rebuilding removes an intentionally stale output file and excludes
  incremental compiler caches from the compiled distribution.
- Passed BugsBuddy's full workspace TypeScript check and all 11 cross-component
  boundary checks. The retained worker Dockerfile and entrypoint hashes match
  the existing image-source manifest.
- Checked syntax of the native acceptance scripts and confirmed the wrapper
  refuses a mutable image tag before attempting Docker.

## Real-image acceptance — 2026-12-06

Built locally with Docker Engine 27.5.1 on Linux amd64, reusing BuildKit's
cached layers, then explicitly ran the standalone wrapper against the installed
image ID:

```text
sha256:dd63b2692f5f545ec0c0f95be613a5753b13e317099c081ed3a40a316703c013
```

The final standalone export passed 13 offline tests, strict NodeNext declaration
consumption and compiled public ESM import. All eight real-image subtests passed:
version, offline build/test, native success, native failure, compiler rejection,
isolation, timeout removal and unchanged-source/cleanup checks. The failure's
supplementary trace remains explicitly partial; no complete input replay is
claimed. No native run was accepted with `evidenceIncomplete`.

See [the dated validation report](validation/2026-12-06/README.md) for committed
receipts and the private, checksummed archive containing raw native output,
the exact standalone source snapshot, image SBOM and vulnerability scan.
The security and notice review identified release blockers, **not** clearance.

## Still required before release

- The broader compatibility acceptance appropriate for the release, including
  retained/manual/scoped paths and the C/C++ image if it is being distributed.
- Wrapper license, upstream redistribution notices, public names, ownership and
  destination approval.
- Remediation or explicitly reviewed exceptions for reported image
  vulnerabilities, and completion of SBOM coverage for bundled tools and notices.
- Signed source/build provenance and an approved immutable registry identity.
- Explicit approval for external repository creation and publication.

No external repository, image push, npm publication, public-crate rerun or AI
model request was part of this local preparation.
