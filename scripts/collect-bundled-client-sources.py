#!/usr/bin/env python3
"""Retain native library source crates from the exact bundled Cargo source lock.

Version comparisons with retained verbose Cargo evidence remain explicit.
This does not reconstruct feature/linker flags or waive mismatched metadata.
"""
import hashlib
import json
import pathlib
import re
import sys
import tarfile
import tomllib
import urllib.request


def collect(pinned, output, runtime_evidence=None):
    receipt = json.loads((pinned / "pinned-sources.json").read_text())
    cargo = next(s for s in receipt["sources"] if s["project"] == "cargo")
    archive = pinned / cargo["file"]
    if hashlib.sha256(archive.read_bytes()).hexdigest() != cargo["sha256"]:
        raise ValueError("Cargo source checksum mismatch")
    with tarfile.open(archive) as source:
        locks = [m for m in source.getmembers() if m.isfile() and m.name.count("/") == 1
                 and m.name.endswith("/Cargo.lock")]
        if len(locks) != 1:
            raise ValueError("Missing Cargo source lock")
        lock_data = source.extractfile(locks[0]).read()
    lock = tomllib.loads(lock_data.decode())
    names = {"libgit2-sys", "libssh2-sys", "curl-sys", "openssl-src", "openssl-sys",
             "libz-sys", "libsqlite3-sys", "zstd-sys"}
    records = []
    output.mkdir(parents=True, exist_ok=True)
    (output / "Cargo.lock").write_bytes(lock_data)
    for package in lock["package"]:
        if package["name"] not in names:
            continue
        if package.get("source") != "registry+https://github.com/rust-lang/crates.io-index":
            raise ValueError("Unrecognized native dependency source")
        identity = package["name"] + "-" + package["version"]
        url = f"https://static.crates.io/crates/{package['name']}/{identity}.crate"
        cached = output / (identity + ".crate")
        if cached.exists():
            data = cached.read_bytes()
        else:
            with urllib.request.urlopen(url, timeout=60) as response:
                data = response.read(64 * 1024 * 1024 + 1)
        if len(data) > 64 * 1024 * 1024 or hashlib.sha256(data).hexdigest() != package["checksum"]:
            raise ValueError("Native source checksum/size mismatch")
        filename = identity + ".crate"
        (output / filename).write_bytes(data)
        with tarfile.open(output / filename) as source:
            members = [m for m in source.getmembers() if m.isfile()]
            # A sys wrapper without actual native source is not sufficient.
            native_count = sum(m.name.endswith((".c", ".cc", ".cpp", ".h"))
                               for m in members)
            notice_count = sum(any(segment.lower().startswith(
                ("license", "copying", "copyright", "notice"))
                for segment in pathlib.PurePosixPath(m.name).parts) for m in members)
        records.append({"name": package["name"], "version": package["version"],
                        "url": url, "file": filename, "sha256": package["checksum"],
                        "bytes": len(data), "nativeSourceFiles": native_count,
                        "noticeFiles": notice_count})
    git = next((r for r in records if r["name"] == "libgit2-sys"), None)
    if not git or git["nativeSourceFiles"] == 0:
        raise ValueError("Bundled libgit2 native source not retained")
    qualifications = []
    runtime = None
    if runtime_evidence:
        runtime_bytes = runtime_evidence.read_bytes()
        (output / "runtime-version-evidence.txt").write_bytes(runtime_bytes)
        text = runtime_bytes.decode()
        match = re.search(r"libgit2:\s+(\S+)\s+\(sys:([^\s)]+)", text)
        if not match:
            raise ValueError("Missing retained libgit2 version evidence")
        runtime = {"libgit2Version": match[1], "libgit2SysVersion": match[2],
                   "evidenceFile": "runtime-version-evidence.txt",
                   "sha256": hashlib.sha256(runtime_bytes).hexdigest(),
                   "basis": "Retained historical verbose probe; current copied-file comparison is supplied separately."}
        if git["version"].split("+")[0] != match[2]:
            qualifications.append({
                "status": "source-lock-wrapper-version-mismatch",
                "component": "libgit2-sys", "sourceLockVersion": git["version"],
                "observedWrapperVersion": match[2], "observedNativeVersion": match[1],
                "explanation": "The native base version agrees, but wrapper metadata differs. Do not claim this source lock reproduces the binary or silently treat it as exact build composition."})
    report = {"schema": "bugsbuddy.bundled-client-source-material/1",
              "cargoSource": cargo, "lockSha256": hashlib.sha256(lock_data).hexdigest(),
              "sources": records, "redistributionApproved": False,
              "runtimeEvidence": runtime, "remainingSourceQualifications": qualifications,
              "limitation": "Conservative native source crates, not proof of exact compiled features, local patches, complete link composition or static relinking sufficiency."}
    (output / "bundled-client-sources.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({"nativeSourceCrates": len(records), "libgit2Version": git["version"]}))


if __name__ == "__main__":
    collect(pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]),
            pathlib.Path(sys.argv[3]) if len(sys.argv) > 3 else None)
