# Docker Hub release workflow

**Prepared, not activated.** This workflow belongs at
`.github/workflows/release.yml` in the exported standalone runner repository.
It is not a workflow for the full BugsBuddy monorepo. Preparing it does not
create repositories, upload images, publish npm packages or change BugsBuddy's
current image defaults.

## Attestation metadata regression checks

The OCI exporter must receive an explicit candidate image name (`--tag`).
BuildKit constructs default attestation subjects from the exported image names;
an unnamed export can produce an empty subject list even though the image and
SBOM/provenance blobs were built successfully. The inspector intentionally
rejects empty or mismatched subjects rather than weakening evidence binding.

Ordinary GitHub checks now include a tiny owned `FROM scratch` OCI metadata
fixture. It exercises the real exporter and strict inspector without rebuilding
the verifier images. Its artifacts are fixture metadata, not native acceptance
of Kani/CBMC. Full verifier candidate builds remain manual.

Binding failures retain a small `*-oci-binding-diagnostics.json` record with
the expected manifest digest and observed subjects. This avoids needing another
full image build merely to understand a missing subject.

## Selected destinations

- Source repository: <https://github.com/rahulku/bb-runner> (private when checked).
- Docker Hub namespace: `rahulskumar`.
- Proposed image repositories: `rahulskumar/kani-worker` and
  `rahulskumar/cbmc-worker`; their existence/ownership has not been checked.

The namespace is recorded in the approval template, but `enabled` and all
review flags remain false. The owner approved the initial runner-only source
upload to the private repository. That does not authorize an image push or a
repository visibility change.

## Candidate-only run

1. Export the standalone project using the [handoff instructions](HANDOFF.md).
2. Place that project in the owner-selected GitHub repository.
3. In Actions, manually run **Runner release candidate** with a version such as
   `0.1.0`, leave the namespace empty if not selected, and leave **publish false**.

There is no automatic branch, pull-request or Git-tag publication trigger.
Candidate-only runs do not need Docker Hub credentials. No run was dispatched
as part of preparing this workflow.

The workflow:

- installs the pinned host dependencies and runs library/declaration checks;
- builds both worker sources for `linux/amd64`, retaining OCI archives with
  BuildKit SPDX SBOM and max-level provenance attestations;
- extracts readable SBOM/provenance JSON and checks their subjects against the
  executable manifests;
- loads only the executable amd64 images locally, runs the existing Rust
  native-acceptance suite and Rust/C/C++ adapter compatibility suite;
- scans both local images with pinned Trivy `v0.77.0`, retaining findings of all
  severities, including unfixed findings;
- uploads the archives, source fingerprint/revision, installed-image records,
  build metadata, scans, native receipts and checksums as `runner-candidate`.

Scan findings are deliberately retained, not turned into a claim of a clean
image. Scan execution errors still fail the run. Release reviewers must inspect
the actual new scan results, not assume old image exceptions transfer to a
new build. These recipes install available OS updates, so rebuilding the same
source does not guarantee identical binaries. The existing accepted local
images are not overwritten by a CI candidate build.

BuildKit attestations are not advertised as independently signed certificates.
The fresh Rust acceptance is broader than the C/C++ adapter compatibility
checks; do not describe them as identical test suites. Native arm64 is not
claimed. Apple Silicon remains amd64 emulation; a changed source/toolchain
requires the appropriate platform acceptance before making new Mac claims.

OCI archives can be several gigabytes. Candidate artifacts expire after seven
days and are not a durable public license/source-delivery location. Use a
suitably sized GitHub runner if the standard runner runs out of disk.

## Enable publication only after review

Before changing any approval flags:

1. Resolve the outstanding [third-party redistribution obligations](NOTICES.md).
   Make the full notice bundle and required corresponding-source/build material
   durably available. Merely linking the MIT wrapper repository is not enough.
2. Record the security review and disposition of known limitations. Additional
   image patching remains deferred by the owner's choice; no security issue is
   silently declared fixed by enabling the workflow.
3. Select and create two **public** Docker Hub repositories under the approved
   namespace: `kani-worker` and `cbmc-worker`. Configure immutable version tags
   where available. The workflow itself does not create repositories.
4. Configure a GitHub environment named **`dockerhub-release`** with required
   reviewers, prevent self-review, and restrict it to approved `v*` release
   tags. Protect the release workflow, approval file and release tags from
   unauthorized edits. Simply naming an environment in YAML does not configure
   reviewer protection.
5. In that environment, set `DOCKERHUB_USERNAME` as a variable and
   `DOCKERHUB_TOKEN` as a secret, with write access limited to the two image
   repositories. Enter credentials through GitHub's secure settings, not source
   files or chat. No registry credential is passed to image builds.
6. In the final standalone checkout, calculate:

   ```sh
   node scripts/release-policy.mjs fingerprint
   ```

7. Populate `release/publication-approval.json` with the exact version,
   namespace and fingerprint, set the reviewed fields only after their reviews
   are actually complete, and supply the real public HTTPS notice, source and
   security-review URLs. These are owner/reviewer statements, not automated
   proof of legal compliance or URL availability.

The fingerprint covers source, image recipes, lockfiles, CI and documentation,
excluding the approval file itself and generated/install outputs. Excluding the
approval file avoids an impossible self-referential hash. Compute the hash in
the exported standalone root, not the monorepo package before export.

Commit the approval, create the matching Git tag such as `v0.1.0`, and dispatch
the workflow **on that tag** with `version=0.1.0`, the approved namespace and
`publish=true`. The policy rejects mismatched sources, version, tag, namespace,
missing notice/source/security statements or a disabled approval file.

## Approve and publish the exact candidate

After candidate checks pass, the publication job waits for the configured
environment reviewers. Review that run's candidate records and scan results
before approval. The same-run artifacts are checksum-checked and bound to the
checked-out revision and fingerprint.

Publication copies the **tested OCI archives**, including their attestation
manifests, to Docker Hub with digest preservation. It does not rebuild the
images or publish the stripped local Docker-daemon copies. Only the requested
version is tagged; no `latest` tag is created.

Both destinations are checked before pushing; missing/non-public repositories,
existing version tags and registry lookup errors fail closed. This check is
not an atomic lock against another publisher; protect the repositories and
enable immutable tags. The two pushes are also not a transaction. If one push
succeeds and the other fails, retain the partial publication receipt, investigate
and prepare an explicitly reviewed recovery. Do not overwrite/delete the first
image merely to make a rerun pass.

A separate clean GitHub runner then pulls both published digests, compares
their filesystem/configuration with the tested candidates, and reruns native
acceptance and compatibility checks. Installed image IDs and registry/index
digests remain distinct. If this check fails, the pushed images still exist:
the workflow marks the run failed and does not update service defaults.

Download and durably retain:

- `runner-candidate`: exact OCI archives and evidence;
- `runner-publication-receipts`: Docker Hub digests, including partial results;
- `runner-published-acceptance`: registry-delivery acceptance.

The public notice/source material and release documentation must accompany
the distributed images; a transient Actions artifact is not a source offer.
Record final registry digests and review records in the standalone release.
Changing CLI/service image selection remains a separate, explicit adoption.
