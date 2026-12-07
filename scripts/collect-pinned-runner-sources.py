#!/usr/bin/env python3
"""Retain explicitly pinned upstream sources; never run downloaded code."""
import hashlib
import json
import pathlib
import urllib.request
import sys


def collect(output):
    output.mkdir(parents=True, exist_ok=True)
    projects = {
        "kani": ("model-checking/kani", "0d2328a93f0e0ff66132d6bfa1a7d884877cf862"),
        "rustup": ("rust-lang/rustup", "edbc831cec44dc2858a4a4dce768c74361d027dc"),
        "tracing-tree": ("Nadrieril/tracing-tree", "841286bfffd3c2200810244506cd127013dbeff9"),
        "fs_at": ("rbtcollins/fs_at", "e8b58a0682496a0c6ddc9eae80942a2f29a5a7e4"),
        "cargo": ("rust-lang/cargo", "514c56dd7321eecbfdcf9b6479519cf4edfab906"),
    }
    previous = {}
    receipt = output / "pinned-sources.json"
    if receipt.exists():
        previous = {record["project"]: record for record in
                    json.loads(receipt.read_text())["sources"]}
    records = []
    for name, (repository, commit) in projects.items():
        url = f"https://codeload.github.com/{repository}/tar.gz/{commit}"
        destination = output / (name + ".tar.gz")
        retained = previous.get(name)
        if (retained and retained.get("commit") == commit and destination.exists()
                and hashlib.sha256(destination.read_bytes()).hexdigest() == retained["sha256"]):
            records.append(retained)
            continue
        with urllib.request.urlopen(url, timeout=60) as response:
            data = response.read(128 * 1024 * 1024 + 1)
        if len(data) > 128 * 1024 * 1024:
            raise ValueError("Source snapshot exceeded size limit")
        destination.write_bytes(data)
        records.append({"project": name, "repository": repository, "commit": commit,
                        "url": url, "file": destination.name, "bytes": len(data),
                        "sha256": hashlib.sha256(data).hexdigest()})
        print(name, len(data), flush=True)
    # The CLI is published as a crate, independently from the full Kani source.
    retained = previous.get("kani-cli")
    if (retained and (output / retained["file"]).exists()
            and hashlib.sha256((output / retained["file"]).read_bytes()).hexdigest()
            == retained["sha256"]):
        records.append(retained)
        (output / "pinned-sources.json").write_text(json.dumps({
            "schema": "bugsbuddy.pinned-runner-source-material/1", "sources": records,
            "limitation": "Pinned source snapshots are not proof of exact linked binary composition."
        }, indent=2) + "\n")
        return
    with urllib.request.urlopen(
            "https://crates.io/api/v1/crates/kani-verifier/0.68.0", timeout=30) as response:
        metadata = json.load(response)
    expected = metadata["version"]["checksum"]
    url = "https://static.crates.io/crates/kani-verifier/kani-verifier-0.68.0.crate"
    with urllib.request.urlopen(url, timeout=60) as response:
        data = response.read(32 * 1024 * 1024 + 1)
    if len(data) > 32 * 1024 * 1024 or hashlib.sha256(data).hexdigest() != expected:
        raise ValueError("CLI crate checksum or size mismatch")
    (output / "kani-verifier-0.68.0.crate").write_bytes(data)
    records.append({"project": "kani-cli", "version": "0.68.0", "url": url,
                    "file": "kani-verifier-0.68.0.crate", "bytes": len(data),
                    "sha256": expected})
    (output / "pinned-sources.json").write_text(json.dumps({
        "schema": "bugsbuddy.pinned-runner-source-material/1", "sources": records,
        "limitation": "Pinned source snapshots are not proof of exact linked binary composition."
    }, indent=2) + "\n")


if __name__ == "__main__":
    collect(pathlib.Path(sys.argv[1]))
