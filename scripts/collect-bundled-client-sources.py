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


def compare_runtime(lock, text):
    """Cargo's sys label calls git2::Version::crate_version, not libgit2-sys."""
    match = re.search(r"libgit2:\s+(\S+)\s+\(sys:([^\s)]+)", text)
    if not match:
        raise ValueError("Missing retained libgit2 version evidence")
    packages = lock["package"]
    git2 = [p for p in packages if p["name"] == "git2"]
    native = [p for p in packages if p["name"] == "libgit2-sys"]
    if len(git2) != 1 or len(native) != 1:
        raise ValueError("Expected unambiguous git2 and libgit2-sys lock entries")
    runtime = {
        "libgit2Version": match[1], "git2CrateVersion": match[2],
        "printedSysVersion": match[2], "printedSysPackage": "git2",
        "sourceLockGit2Version": git2[0]["version"],
        "sourceLockLibgit2SysVersion": native[0]["version"],
        "interpretation": "Cargo calls git2::Version::crate_version(); its CARGO_PKG_VERSION belongs to git2 despite the sys label and misleading upstream comment.",
    }
    qualifications = []
    for component, expected, observed in (
            ("git2", git2[0]["version"], match[2]),
            ("libgit2", native[0]["version"].partition("+")[2], match[1])):
        if not expected or expected != observed:
            qualifications.append({
                "status": "source-lock-runtime-version-mismatch",
                "component": component, "sourceLockVersion": expected or None,
                "observedVersion": observed,
                "explanation": "Compare package identities separately; agreement does not establish complete binary composition."})
    runtime["versionComparison"] = "matched" if not qualifications else "mismatched"
    return runtime, qualifications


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
    version_producer = None
    if runtime_evidence:
        runtime_bytes = runtime_evidence.read_bytes()
        (output / "runtime-version-evidence.txt").write_bytes(runtime_bytes)
        text = runtime_bytes.decode()
        runtime, qualifications = compare_runtime(lock, text)
        runtime.update({"evidenceFile": "runtime-version-evidence.txt",
                   "sha256": hashlib.sha256(runtime_bytes).hexdigest(),
                   "basis": "Retained historical verbose probe; current copied-file comparison is supplied separately."})
        package = next(p for p in lock["package"] if p["name"] == "git2")
        if package.get("source") != "registry+https://github.com/rust-lang/crates.io-index":
            raise ValueError("Unrecognized git2 version-producer source")
        filename = "git2-" + package["version"] + ".crate"
        cached = output / filename
        url = "https://static.crates.io/crates/git2/" + filename
        if cached.exists():
            data = cached.read_bytes()
        else:
            with urllib.request.urlopen(url, timeout=60) as response:
                data = response.read(8 * 1024 * 1024 + 1)
        if len(data) > 8 * 1024 * 1024 or hashlib.sha256(data).hexdigest() != package["checksum"]:
            raise ValueError("git2 version-producer source checksum/size mismatch")
        cached.write_bytes(data)
        version_producer = {"name": "git2", "version": package["version"],
                            "file": filename, "url": url, "bytes": len(data),
                            "sha256": package["checksum"]}
    report = {"schema": "bugsbuddy.bundled-client-source-material/2",
              "cargoSource": cargo, "lockSha256": hashlib.sha256(lock_data).hexdigest(),
              "sources": records, "redistributionApproved": False,
              "versionProducerSource": version_producer,
              "runtimeEvidence": runtime, "remainingSourceQualifications": qualifications,
              "limitation": "Conservative native source crates, not proof of exact compiled features, local patches, complete link composition or static relinking sufficiency."}
    (output / "bundled-client-sources.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({"nativeSourceCrates": len(records), "libgit2Version": git["version"]}))


if __name__ == "__main__":
    collect(pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]),
            pathlib.Path(sys.argv[3]) if len(sys.argv) > 3 else None)
