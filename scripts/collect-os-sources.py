#!/usr/bin/env python3
"""Retain exact distro source descriptors and checksum-verified source files.

No package installation, builds, containers or license-approval mutations.
HTTPS transport + descriptor hashes are verified; OpenPGP signature verification
is explicitly NOT claimed by this collector.
"""
import argparse
import concurrent.futures
import hashlib
import json
import pathlib
import re
import urllib.error
import urllib.parse
import urllib.request


def fields(text):
    result, key = {}, None
    for line in text.splitlines():
        if line.startswith("-----BEGIN PGP SIGNATURE-----"):
            break
        if line[:1].isspace() and key:
            result[key] += "\n" + line.strip()
        elif ":" in line and not line.startswith("-"):
            key, value = line.split(":", 1)
            result[key] = value.strip()
    return result


def source_files(text, source, version):
    descriptor = fields(text)
    if descriptor.get("Source") != source or descriptor.get("Version") != version:
        raise ValueError("Source descriptor identity mismatch")
    entries = []
    for line in descriptor.get("Checksums-Sha256", "").splitlines():
        if not line.strip():
            continue
        checksum, length, filename = line.split()
        if (not re.fullmatch(r"[a-f0-9]{64}", checksum)
                or not re.fullmatch(r"[A-Za-z0-9_.+~%-]+", filename)
                or filename in {".", ".."}):
            raise ValueError("Unsafe source descriptor entry")
        if int(length) < 0:
            raise ValueError("Invalid source file length")
        entries.append((filename, int(length), checksum))
    if not entries or len({e[0] for e in entries}) != len(entries):
        raise ValueError("Missing or duplicate source checksums")
    return entries


def collect(inventory, destination, workers=4):
    destination.mkdir(parents=True, exist_ok=True)
    tasks = {}
    for image, info in inventory["images"].items():
        family = "debian" if image == "kani" else "ubuntu"
        for package in info["packages"]:
            name, version = package["source"], package["sourceVersion"]
            if not re.fullmatch(r"[a-z0-9][a-z0-9+.-]*", name):
                raise ValueError("Invalid source package name")
            if not re.fullmatch(r"[A-Za-z0-9.+:~_-]+", version):
                raise ValueError("Invalid source version")
            task = tasks.setdefault((family, name, version), set())
            task.add(package["package"])

    def fetch(task):
        (family, source, version), binaries = task
        relative = pathlib.Path(family) / source / version.replace(":", "%3A")
        directory = destination / relative
        directory.mkdir(parents=True, exist_ok=True)
        prefix = source[:4] if source.startswith("lib") else source[0]
        file_version = version.split(":", 1)[-1]
        descriptor_name = f"{source}_{file_version}.dsc"
        roots = (["https://deb.debian.org/debian/pool/main/",
                  "https://security.debian.org/debian-security/pool/updates/main/"]
                 if family == "debian" else
                 ["https://archive.ubuntu.com/ubuntu/pool/main/",
                  "https://security.ubuntu.com/ubuntu/pool/main/",
                  "https://archive.ubuntu.com/ubuntu/pool/universe/"])
        record = {"distribution": family, "source": source, "version": version,
                  "binaryPackages": sorted(binaries), "files": [],
                  "descriptorSignatureVerified": False}
        attempts = []
        try:
            descriptor_data = None
            for root in roots:
                base = root + prefix + "/" + source + "/"
                url = base + urllib.parse.quote(descriptor_name, safe="+~._-")
                try:
                    with urllib.request.urlopen(url, timeout=30) as response:
                        descriptor_data = response.read(2 * 1024 * 1024)
                    entries = source_files(descriptor_data.decode(), source, version)
                    break
                except (urllib.error.URLError, ValueError) as error:
                    attempts.append({"url": url, "error": str(error)})
            if descriptor_data is None or len(attempts) == len(roots):
                raise ValueError("Exact descriptor unavailable at checked vendor locations")
            (directory / descriptor_name).write_bytes(descriptor_data)
            record["descriptor"] = {"url": url,
                                    "path": str(relative / descriptor_name),
                                    "sha256": hashlib.sha256(descriptor_data).hexdigest()}
            for filename, length, expected in entries:
                if length > 2 * 1024 * 1024 * 1024:
                    raise ValueError("Source file exceeds 2 GiB safety limit")
                target = directory / filename
                file_url = base + urllib.parse.quote(filename, safe="+~._-")
                digest = hashlib.sha256()
                size = 0
                if target.exists():
                    stream = target.open("rb")
                else:
                    stream = urllib.request.urlopen(file_url, timeout=60)
                temporary = target.with_name(filename + ".partial")
                try:
                    with stream, temporary.open("wb") as out:
                        while chunk := stream.read(1024 * 1024):
                            size += len(chunk)
                            if size > length:
                                raise ValueError("Source file exceeded descriptor size")
                            digest.update(chunk)
                            out.write(chunk)
                    if size != length or digest.hexdigest() != expected:
                        raise ValueError("Source file checksum/size mismatch")
                    temporary.replace(target)
                finally:
                    temporary.unlink(missing_ok=True)
                record["files"].append({"url": file_url, "path": str(relative / filename),
                                        "bytes": size, "sha256": expected})
            record["status"] = "vendor-source-files-collected"
        except Exception as error:
            record["status"] = "unresolved"
            record["error"] = str(error)
            record["attempts"] = attempts
        print(json.dumps({key: record[key] for key in
                          ("distribution", "source", "version", "status")}), flush=True)
        return record

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as executor:
        records = list(executor.map(fetch, sorted(tasks.items())))
    result = {"schema": "bugsbuddy.vendor-os-source-material/1",
              "redistributionApproved": False, "sources": records,
              "limitations": [
                  "Does not claim independent verification of vendor OpenPGP signatures.",
                  "Source versions derive from the retained image's package database.",
                  "Source archives include vendor packaging/build recipes, not proof of reproducible builds.",
                  "Collected files still need durable delivery and distributor review."]}
    (destination / "os-sources.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({"collected": sum(r["status"] != "unresolved" for r in records),
                      "unresolved": sum(r["status"] == "unresolved" for r in records)}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inventory", type=pathlib.Path)
    parser.add_argument("output", type=pathlib.Path)
    parser.add_argument("--workers", type=int, default=4, choices=range(1, 9))
    args = parser.parse_args()
    collect(json.loads(args.inventory.read_text()), args.output, args.workers)
