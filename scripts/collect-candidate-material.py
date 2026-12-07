#!/usr/bin/env python3
"""Inspect retained OCI bytes without loading or executing a container.

Python standard library only. Output is generated evidence, never release
approval. The caller must independently verify the downloaded ZIP's digest.
"""
import argparse
import hashlib
import json
import pathlib
import re
import shutil
import tarfile
import zipfile


def safe_name(name):
    path = pathlib.PurePosixPath(name.removeprefix("./"))
    if path.is_absolute() or ".." in path.parts or "\\" in name:
        raise ValueError("Unsafe archive path: " + name)
    return str(path)


def copy_hashed(source, destination, expected=None):
    destination.parent.mkdir(parents=True, exist_ok=True)
    h = hashlib.sha256()
    with destination.open("wb") as out:
        while chunk := source.read(1024 * 1024):
            h.update(chunk)
            out.write(chunk)
    digest = h.hexdigest()
    if expected and digest != expected:
        destination.unlink()
        raise ValueError("Checksum mismatch: " + str(destination))
    return digest


def wanted(name):
    return (name in {"var/lib/dpkg/status", "etc/os-release", "usr/lib/os-release"}
            or name.startswith(("usr/share/doc/", "usr/share/common-licenses/",
                                "opt/bugsbuddy-toolchain-inventory/"))
            or bool(re.search(r"(?:^|/)(?:licen[sc]es?|copying|copyright|notice|authors)"
                              r"(?:[./_-]|$)", name, re.IGNORECASE)))


def collect(archive, output, reference_payload=None):
    output.mkdir(parents=True, exist_ok=True)
    images = {}
    reference = (json.loads(reference_payload.read_text())["components"]
                 if reference_payload else [])
    with zipfile.ZipFile(archive) as zipped:
        if len(set(zipped.namelist())) != len(zipped.namelist()):
            raise ValueError("Duplicate ZIP members")
        checksums = {}
        for line in zipped.read("SHA256SUMS").decode().splitlines():
            digest, name = line.split(maxsplit=1)
            name = safe_name(name.lstrip("*"))
            if len(digest) != 64 or any(c not in "0123456789abcdef" for c in digest):
                raise ValueError("Invalid SHA256SUMS entry")
            if name in checksums:
                raise ValueError("Duplicate checksum entry")
            checksums[name] = digest
        for name in zipped.namelist():
            name = safe_name(name)
            if name == "SHA256SUMS":
                continue
            if name not in checksums:
                raise ValueError("Unchecksummed candidate file: " + name)
            with zipped.open(name) as stream:
                copy_hashed(stream, output / "candidate" / name, checksums[name])
        if set(checksums) != set(zipped.namelist()) - {"SHA256SUMS"}:
            raise ValueError("Missing candidate files")
        (output / "candidate/SHA256SUMS").write_bytes(zipped.read("SHA256SUMS"))
    for tool in ("kani", "cbmc"):
        oci = output / "oci" / tool
        with tarfile.open(output / "candidate" / (tool + ".oci.tar")) as outer:
            seen = set()
            for member in outer:
                name = safe_name(member.name)
                if not member.isfile():
                    if member.isdir():
                        continue
                    raise ValueError("Unexpected OCI link or special file")
                if name in seen:
                    raise ValueError("Duplicate OCI member")
                seen.add(name)
                if name in ("index.json", "oci-layout"):
                    expected = None
                elif (name.startswith("blobs/sha256/")
                      and len(name.split("/")) == 3
                      and len(name.split("/")[-1]) == 64):
                    expected = name.split("/")[-1]
                else:
                    raise ValueError("Unexpected OCI file: " + name)
                copy_hashed(outer.extractfile(member), oci / name, expected)

        def blob(digest):
            algorithm, value = digest.split(":")
            if algorithm != "sha256" or len(value) != 64 or any(
                    c not in "0123456789abcdef" for c in value):
                raise ValueError("Invalid OCI digest")
            return oci / "blobs/sha256" / value

        index = json.loads((oci / "index.json").read_text())
        runtimes, visited = [], set()

        def visit(descriptor):
            if descriptor["digest"] in visited:
                return
            visited.add(descriptor["digest"])
            document = json.loads(blob(descriptor["digest"]).read_text())
            if "manifests" in document:
                for child in document["manifests"]:
                    visit(child)
            elif any(layer.get("mediaType") == "application/vnd.in-toto+json"
                     for layer in document.get("layers", [])):
                return
            else:
                runtime_config = json.loads(blob(document["config"]["digest"]).read_text())
                if (runtime_config.get("os") != "linux"
                        or runtime_config.get("architecture") != "amd64"):
                    raise ValueError("Unexpected executable platform")
                runtimes.append(descriptor)

        for descriptor in index["manifests"]:
            visit(descriptor)
        if len(runtimes) != 1:
            raise ValueError("Expected one amd64 runtime")
        descriptor = runtimes[0]
        identity = json.loads((output / "candidate" /
                               (tool + "-oci-identity.json")).read_text())
        if descriptor["digest"] != identity["manifest"]:
            raise ValueError("Candidate manifest identity mismatch")
        manifest = json.loads(blob(descriptor["digest"]).read_text())
        if manifest["config"]["digest"] != identity["config"]:
            raise ValueError("Candidate config identity mismatch")
        config = json.loads(blob(identity["config"]).read_text())
        installed = json.loads((output / "candidate" /
                                (tool + "-installed.json")).read_text())[0]
        if config["rootfs"] != installed["RootFS"]:
            # OCI uses lowercase keys, Docker uses title-case keys.
            if (config["rootfs"]["type"] != installed["RootFS"]["Type"]
                    or config["rootfs"]["diff_ids"] != installed["RootFS"]["Layers"]):
                raise ValueError("Installed filesystem differs from OCI config")
        retained, links, payload_hashes = {}, {}, {}
        expected_payload = {safe_name(item["path"].lstrip("/")): item["sha256"]
                            for item in reference if item["tool"] == tool}
        for layer in manifest["layers"]:
            # Keep only notice/inventory data. Never create archived links,
            # devices or executable paths, and apply OCI whiteouts in order.
            written = set()
            with tarfile.open(blob(layer["digest"]), mode="r|*") as contents:
                for member in contents:
                    name = safe_name(member.name)
                    p = pathlib.PurePosixPath(name)
                    if p.name.startswith(".wh."):
                        target = (str(p.parent) if p.name == ".wh..wh..opq"
                                  else str(p.parent / p.name[4:]))
                        for mapping in (retained, links, payload_hashes):
                            for old in list(mapping):
                                if old not in written and (
                                        old == target or old.startswith(target + "/")):
                                    mapping.pop(old)
                        continue
                    if name in expected_payload and member.isfile() and not wanted(name):
                        digest = hashlib.sha256()
                        stream = contents.extractfile(member)
                        while chunk := stream.read(1024 * 1024):
                            digest.update(chunk)
                        payload_hashes[name] = digest.hexdigest()
                        written.add(name)
                        continue
                    if not wanted(name) or member.isdir():
                        continue
                    retained.pop(name, None)
                    links.pop(name, None)
                    written.add(name)
                    if member.isfile():
                        if member.size > 64 * 1024 * 1024:
                            raise ValueError("Unexpectedly large notice member")
                        data = contents.extractfile(member).read()
                        destination = output / "notices" / tool / name
                        destination.parent.mkdir(parents=True, exist_ok=True)
                        destination.write_bytes(data)
                        retained[name] = hashlib.sha256(data).hexdigest()
                        if name in expected_payload:
                            payload_hashes[name] = retained[name]
                    elif member.issym() or member.islnk():
                        links[name] = {"target": member.linkname,
                                       "kind": "symbolic" if member.issym() else "hard"}
        # Delete data removed by a later layer, including opaque whiteouts.
        notice_root = output / "notices" / tool
        for path in notice_root.rglob("*"):
            if path.is_file() and str(path.relative_to(notice_root)) not in retained:
                path.unlink()
        status = (notice_root / "var/lib/dpkg/status").read_text()
        packages = []
        for stanza in status.split("\n\n"):
            fields = {}
            for line in stanza.splitlines():
                if line and not line[0].isspace() and ":" in line:
                    k, v = line.split(":", 1)
                    fields[k] = v.strip()
            if fields.get("Status") != "install ok installed":
                continue
            source = fields.get("Source", fields["Package"]).split()
            packages.append({"package": fields["Package"], "version": fields["Version"],
                             "architecture": fields.get("Architecture"),
                             "source": source[0],
                             "sourceVersion": source[1].strip("()") if len(source) > 1
                             else fields["Version"]})
        images[tool] = {"manifest": identity["manifest"], "config": identity["config"],
                        "packages": packages, "retainedFiles": retained,
                        "linksNotCreated": links,
                        "referencedPayloadComparison": {
                            "expectedFiles": len(expected_payload),
                            "matchedFiles": sum(payload_hashes.get(name) == digest
                                                for name, digest in expected_payload.items()),
                            "mismatchedOrMissing": [
                                {"path": name, "expected": digest,
                                 "actual": payload_hashes.get(name)}
                                for name, digest in expected_payload.items()
                                if payload_hashes.get(name) != digest],
                            "limitation": "Compares the referenced copied files only; not an inventory of every file in the image."}}
        # Original OCI archives are retained, so scratch blob copies can go.
        shutil.rmtree(oci)
    report = {"schema": "bugsbuddy.candidate-redistribution-material/1",
              "images": images, "redistributionApproved": False,
              "limitations": ["Notice collection is not legal approval.",
                              "No image code was executed or rebuilt.",
                              "Corresponding source still requires collection and review."]}
    (output / "candidate-material.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({tool: {"packages": len(image["packages"]),
                            "noticeFiles": len(image["retainedFiles"])}
                      for tool, image in images.items()}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=pathlib.Path)
    parser.add_argument("output", type=pathlib.Path)
    parser.add_argument("--reference-payload", type=pathlib.Path)
    args = parser.parse_args()
    if args.output.exists():
        parser.error("Output must be a new directory to avoid stale evidence")
    collect(args.archive, args.output, args.reference_payload)
