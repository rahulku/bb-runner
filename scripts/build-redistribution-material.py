#!/usr/bin/env python3
"""Assemble documents/source material without enabling redistribution approval."""
import argparse
import hashlib
import json
import pathlib
import re
import shutil
import subprocess
import tarfile
import zipfile


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def copy(source, destination, expected=None):
    if expected and digest(source) != expected:
        raise ValueError("Evidence checksum mismatch: " + str(source))
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, destination)


def assemble(candidate, evidence, standalone, output, payload):
    if output.exists():
        raise ValueError("Bundle output must be a new directory")
    output.mkdir(parents=True)
    docs, sources = output / "notices", output / "sources"
    docs.mkdir()
    sources.mkdir()
    records = candidate / "candidate"
    approval = json.loads((records / "publication-approval.json").read_text())
    if approval["enabled"]:
        raise ValueError("This material collector must not consume an enabled publication approval")
    expected = (records / "source-fingerprint.txt").read_text().strip()
    actual = subprocess.check_output(
        ["node", "scripts/release-policy.mjs", "fingerprint"], cwd=standalone, text=True).strip()
    if actual != expected:
        raise ValueError("Standalone source differs from the tested candidate")
    shutil.copytree(standalone, sources / "bugsbuddy-runner",
                    ignore=shutil.ignore_patterns("node_modules", "dist", ".git", "generated-artifacts"))
    shutil.copytree(candidate / "notices", docs / "images")
    for name in ("source-fingerprint.txt", "source-revision.txt", "version.txt",
                 "kani-oci-identity.json", "cbmc-oci-identity.json",
                 "container-acceptance.tap", "local-compatibility.tap", "publication-approval.json"):
        copy(records / name, docs / "evidence" / name)
    for name in ("candidate-material.json", "platform-reachability.json"):
        copy(candidate / name, docs / "evidence" / name)
    if payload:
        copy(payload, docs / "evidence/payload-comparison.json")
    cargo = json.loads((evidence / "cargo-notices.json").read_text())
    supplements = json.loads((evidence / "cargo-upstream-notices.json").read_text())
    reachability = json.loads((candidate / "platform-reachability.json").read_text())
    excluded = {p["name"] + "-" + p["version"] for p in reachability["platformExcludedPackages"]}
    selected = {p["name"] + "-" + p["version"] for p in cargo["packages"]} - excluded
    supplemented = {p["package"] for p in supplements["sources"]}
    missing = {p["name"] + "-" + p["version"] for p in cargo["packages"]
               if not p["notices"] and p["name"] + "-" + p["version"] not in supplemented}
    unexplained = missing - excluded - {"fs_at-0.2.1"}
    if unexplained:
        raise ValueError("Unresolved selected crate notices: " + ", ".join(sorted(unexplained)))
    for package in cargo["packages"]:
        identity = package["name"] + "-" + package["version"]
        if identity not in selected:
            continue
        copy(evidence / package["sourceArchive"], sources / "rust" / (identity + ".crate"),
             package["checksum"])
        for notice in package["notices"]:
            copy(evidence / "cargo-notices" / identity / notice["path"],
                 docs / "rust" / identity / notice["path"], notice["sha256"])
    for notice in supplements["sources"]:
        if notice["package"] in selected:
            copy(evidence / notice["file"], docs / notice["file"], notice["sha256"])
    for name in ("cargo-notices.json", "cargo-upstream-notices.json", "node-runtime.json"):
        copy(evidence / name, docs / "evidence" / name)
    shutil.copytree(evidence / "node", docs / "node")
    # Retain the missing npm package's exact upstream notice, not a generic MIT text.
    upstream = json.loads((evidence / "upstream-sources.json").read_text())
    for source in upstream["sources"]:
        if source["file"].endswith((".html", ".json", ".txt")) and "/LICENSE" not in source["file"]:
            continue
        basename = pathlib.PurePosixPath(source["file"]).name.lower()
        destination = docs if basename.startswith(
            ("license", "copying", "copyright", "notice", "authors")) else sources
        copy(evidence / source["file"], destination / source["file"], source["sha256"])
    minisat = evidence / "upstream/minisat2/LICENSE"
    if minisat.exists():
        copy(minisat, docs / "upstream/minisat2/LICENSE")
    copy(evidence / "upstream-sources.json", docs / "evidence/upstream-sources.json")
    pinned = json.loads((candidate / "pinned-sources/pinned-sources.json").read_text())
    for source in pinned["sources"]:
        copy(candidate / "pinned-sources" / source["file"],
             sources / "pinned" / source["file"], source["sha256"])
    copy(candidate / "pinned-sources/pinned-sources.json", docs / "evidence/pinned-sources.json")
    client = json.loads((candidate / "bundled-client-sources/bundled-client-sources.json").read_text())
    for source in client["sources"] + ([client["versionProducerSource"]]
                                     if client.get("versionProducerSource") else []):
        archive = candidate / "bundled-client-sources" / source["file"]
        copy(archive, sources / "bundled-client" / source["file"], source["sha256"])
        with tarfile.open(archive) as packaged:
            for member in packaged:
                name = pathlib.PurePosixPath(member.name)
                if name.is_absolute() or ".." in name.parts or "\\" in member.name:
                    raise ValueError("Unsafe native source member")
                if member.isfile() and re.search(
                        r"(?:^|/)(?:licen[sc]es?|copying|copyright|notice|authors)(?:[./_-]|$)",
                        member.name, re.IGNORECASE):
                    if member.size > 8 * 1024 * 1024:
                        raise ValueError("Unexpectedly large native notice")
                    target = docs / "bundled-client" / source["file"] / str(name)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(packaged.extractfile(member).read())
    copy(candidate / "bundled-client-sources/Cargo.lock",
         sources / "bundled-client/Cargo.lock", client["lockSha256"])
    copy(candidate / "bundled-client-sources/bundled-client-sources.json",
         docs / "evidence/bundled-client-sources.json")
    copy(pathlib.Path(__file__).parent.parent /
         "release/redistribution-material/CARGO-VERSION-CLARIFICATION.md",
         docs / "evidence/CARGO-VERSION-CLARIFICATION.md")
    if client.get("runtimeEvidence"):
        runtime = client["runtimeEvidence"]
        copy(candidate / "bundled-client-sources" / runtime["evidenceFile"],
             docs / "evidence" / runtime["evidenceFile"], runtime["sha256"])
    reference = json.loads((candidate / "reference-licenses/reference.json").read_text())
    copy(candidate / "reference-licenses/Apache-2.0.txt",
         docs / "rust/fs_at-0.2.1/Apache-2.0-reference.txt", reference["sha256"])
    copy(candidate / "reference-licenses/reference.json", docs / "rust/fs_at-0.2.1/reference.json")
    os_sources = json.loads((candidate / "os-sources/os-sources.json").read_text())
    for source in os_sources["sources"]:
        if source["status"] != "vendor-source-files-collected":
            raise ValueError("OS source collection is incomplete")
        for item in [source["descriptor"], *source["files"]]:
            copy(candidate / "os-sources" / item["path"],
                 sources / "os" / item["path"], item["sha256"])
    copy(candidate / "os-sources/os-sources.json", docs / "evidence/os-sources.json")
    tools = sources / "material-tools"
    script_root = pathlib.Path(__file__).parent
    for name in ("collect-candidate-material.py", "collect-os-sources.py",
                 "collect-pinned-runner-sources.py", "cargo-notice-reachability.py",
                 "collect-bundled-client-sources.py",
                 "build-redistribution-material.py", "collect-cargo-notices.mjs",
                 "fill-missing-cargo-notices.mjs", "notice-paths.mjs", "notice-source.mjs"):
        copy(script_root / name, tools / "scripts" / name)
    copy(script_root.parent / "release/notice-source-bindings.json",
         tools / "release/notice-source-bindings.json")
    (tools / "package.json").write_text(json.dumps({
        "name": "bugsbuddy-redistribution-material-tools", "private": True,
        "type": "module", "license": "MIT", "engines": {"node": ">=22"},
        "dependencies": {"smol-toml": "1.9.1"}}, indent=2) + "\n")
    copy(sources / "bugsbuddy-runner/LICENSE", tools / "LICENSE")
    scope = {
        "schema": "bugsbuddy.runner-redistribution-material/1",
        "version": (records / "version.txt").read_text().strip(),
        "status": "assembled-for-distributor-review",
        "publicationApproved": False, "redistributionApproved": False,
        "sourceFingerprint": expected,
        "sourceRevision": (records / "source-revision.txt").read_text().strip(),
        "osSourceVersions": len(os_sources["sources"]),
        "includedRegistrySourceArchives": len(selected),
        "platformExcludedRegistryPackages": len(excluded),
        "bundledClientNativeSourceCrates": len(client["sources"]),
        "remainingBundledClientSourceQualifications": client["remainingSourceQualifications"],
        "priorMissingNoticesNowPlatformExcluded": sorted(missing & excluded),
        "referenceLicenseDisclosures": [reference],
        "remainingDistributorActions": [
            "Review the collected material, target-scope exclusions and fs_at reference-license disclosure.",
            "Confirm the exact composition/source obligations of bundled static tool libraries; source inventories are conservative, not a reconstructed build graph.",
            "Provide durable public HTTPS delivery of the notice/source material alongside the approved binaries.",
            "Retain any required relinking/build material and review upstream advertising/source obligations.",
            "Complete security review and exact release approval separately; no flags were enabled."],
        "limitations": [
            "This is evidence/material preparation, not a legal opinion or a compliance certification.",
            "Vendor source files match exact descriptor versions, sizes and SHA256 hashes; OpenPGP signature verification is not claimed.",
            "Only Linux/amd64 lock-graph reachability is assessed; this is not exclusion evidence for arbitrary copied binaries.",
            "Unknown target conditions and missing dependency manifests retain edges.",
            "No images were built, executed, uploaded or published by this assembly."]}
    (docs / "BUNDLE-STATUS.json").write_text(json.dumps(scope, indent=2) + "\n")
    readme = """# BugsBuddy runner redistribution material

This material accompanies the exact candidate identities and source fingerprint
in `evidence/`. It does not enable or authorize publication.

## Required acknowledgement

This product includes software developed by Daniel Kroening,
Edmund Clarke,
Computer Science Department, University of Oxford
Computer Science Department, Carnegie Mellon University

See the retained upstream CBMC licenses for the full BSD-4-Clause terms.
BugsBuddy's MIT license does not relicense upstream software.

## Contents and scope

`images/` retains actual image notices, copyright texts and common licenses.
`rust/` and `cargo-upstream-notices/` retain collected crate notices and their
source identities; `node/` and `upstream/entities-3.1.0/LICENSE` cover the host
library dependency notices. The separate source archive includes the exact
runner source, vendor OS source files, upstream snapshots and selected
checksum-verified Rust registry sources.

`bundled-client/` contains notices from the native source crates selected by
the exact bundled Cargo source lock, including libgit2's actual native source.
The source archive also retains these crates and the pinned full Cargo source.
This improves source coverage but does not reconstruct compiled feature or
linker flags, prove absence of downstream patches, or certify relinking sufficiency.
Cargo's printed `sys:` value is the git2 package version, not libgit2-sys.
Those package identities are compared separately in
`evidence/bundled-client-sources.json`; see the accompanying
`evidence/CARGO-VERSION-CLARIFICATION.md`. Real version mismatches are retained
in `BUNDLE-STATUS.json`. Agreement is not proof of complete binary composition.

The platform graph intentionally retains all features and dev/build edges.
Only provably false platform edges are removed. Its excluded packages are
omitted from this source-delivery payload, not silently declared licensed.
This analysis is not an exact binary link graph.

`fs_at` declares Apache-2.0 in its verified source but does not ship a separate
project license/NOTICE file. Its source snapshot and the unmodified official
Apache 2.0 text are supplied, with their provenance. No copyright holder or
project-authored notice was invented. Review this disclosure before distribution.

## Source delivery and outstanding decisions

See `BUNDLE-STATUS.json`. Downloading/collecting source is not a source offer.
The distributor must provide durable delivery, confirm static-library source
and any relinking obligations, and review the exact distribution. Do not use
an expiring CI artifact or the private source repository as the public source
delivery location. Security acceptance and registry publication remain separate.

Verify every file using `sha256sum --check SHA256SUMS` after extracting each
archive. No image is included in these material archives or executed by them.
"""
    (docs / "README.md").write_text(readme)
    copy(sources / "bugsbuddy-runner/LICENSE", docs / "BUGSBUDDY-LICENSE")
    copy(docs / "README.md", sources / "README.md")
    receipts = []
    for folder in (docs, sources):
        files = sorted(p for p in folder.rglob("*") if p.is_file())
        for path in files:
            if path.is_symlink():
                raise ValueError("Bundle must not contain links")
        checksum_text = "".join(digest(p) + "  " + p.relative_to(folder).as_posix()
                                + "\n" for p in files)
        (folder / "SHA256SUMS").write_text(checksum_text)
        if folder == docs:
            archive = output / "bugsbuddy-runner-0.1.0-notices.zip"
            with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as zipped:
                for path in sorted(folder.rglob("*")):
                    if path.is_file():
                        zipped.write(path, path.relative_to(folder))
        else:
            # Vendor archives are already compressed; do not waste another gzip pass.
            archive = output / "bugsbuddy-runner-0.1.0-sources.tar"
            with tarfile.open(archive, "w") as tar:
                tar.add(folder, arcname="sources", recursive=True)
        receipts.append({"file": archive.name, "bytes": archive.stat().st_size,
                         "sha256": digest(archive)})
    (output / "bundle-receipts.json").write_text(json.dumps(receipts, indent=2) + "\n")
    print(json.dumps({"status": scope["status"], "receipts": receipts}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("candidate", "evidence", "standalone", "output"):
        parser.add_argument(name, type=pathlib.Path)
    parser.add_argument("--payload-comparison", type=pathlib.Path)
    args = parser.parse_args()
    assemble(args.candidate, args.evidence, args.standalone, args.output,
             args.payload_comparison)
