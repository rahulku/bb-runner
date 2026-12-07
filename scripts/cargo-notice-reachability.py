#!/usr/bin/env python3
"""Conservative lock-graph reachability for the shipped Linux/amd64 target.

All features and dev/build edges are retained. Only demonstrably false platform
conditions remove edges; missing manifests/unknown cfgs never justify exclusion.
This is not an exact linked-binary SBOM or a license decision.
"""
import argparse
import hashlib
import json
import pathlib
import re
import tarfile
import tomllib

CFG = {"target_os": "linux", "target_arch": "x86_64", "target_env": "gnu",
       "target_vendor": "unknown", "target_family": "unix",
       "target_pointer_width": "64", "target_endian": "little"}


def platform(condition):
    if not re.match(r"^\s*cfg\s*\(", condition):
        if re.fullmatch(r"[a-z0-9_]+-[a-z0-9_]+-[a-z0-9_-]+", condition):
            return condition == "x86_64-unknown-linux-gnu"
        return None
    matches = list(re.finditer(r'"[^"]*"|[A-Za-z0-9_]+|[(),=]', condition))
    end = 0
    for match in matches:
        if condition[end:match.start()].strip():
            return None
        end = match.end()
    if condition[end:].strip():
        return None
    tokens = [match.group() for match in matches]
    position = 0

    def expression():
        nonlocal position
        name = tokens[position]
        position += 1
        if position < len(tokens) and tokens[position] == "(":
            position += 1
            values = []
            while tokens[position] != ")":
                values.append(expression())
                if tokens[position] == ",":
                    position += 1
            position += 1
            if name == "cfg" and len(values) == 1:
                return values[0]
            if name == "not" and len(values) == 1:
                return None if values[0] is None else not values[0]
            if name == "all":
                return False if False in values else (True if all(v is True for v in values) else None)
            if name == "any":
                return True if True in values else (False if all(v is False for v in values) else None)
            return None
        if position < len(tokens) and tokens[position] == "=":
            position += 1
            value = json.loads(tokens[position])
            position += 1
            return CFG[name] == value if name in CFG else None
        return {"unix": True, "windows": False}.get(name)
    try:
        value = expression()
        return value if position == len(tokens) else None
    except (ValueError, IndexError):
        return None


def manifests(archive):
    result = {}
    with tarfile.open(archive) as source:
        members = [m for m in source.getmembers() if m.isfile()
                   and (m.name.endswith("/Cargo.toml") or m.name == "Cargo.toml")]
        for member in members:
            if member.size > 2 * 1024 * 1024:
                raise ValueError("Unexpectedly large Cargo manifest")
            raw = source.extractfile(member).read()
            try:
                document = tomllib.loads(raw.decode())
            except (tomllib.TOMLDecodeError, UnicodeDecodeError):
                continue  # intentionally invalid test fixtures are not metadata
            result[member.name] = (document, hashlib.sha256(raw).hexdigest())
    return result


def package_manifests(documents):
    lookup = {}
    roots = sorted(documents, key=len)
    for member, (doc, digest) in documents.items():
        package = doc.get("package")
        if not package or not isinstance(package.get("name"), str):
            continue
        workspace = next((documents[p][0].get("workspace", {})
                          for p in reversed(roots)
                          if member.startswith(str(pathlib.PurePosixPath(p).parent) + "/")
                          and documents[p][0].get("workspace")), {})
        version = package.get("version")
        if isinstance(version, dict):
            version = workspace.get("package", {}).get("version")
        if not isinstance(version, str):
            continue
        key = (package["name"], version)
        value = (doc, workspace, digest)
        if key in lookup and (lookup[key] is None or lookup[key][2] != digest):
            lookup[key] = None  # ambiguous fixture identity: keep unknown edges
        else:
            lookup[key] = value
    return lookup


def dependency_platforms(metadata, child):
    if metadata is None:
        return [None]
    doc, workspace, _ = metadata
    conditions = []
    tables = [(True, doc)]
    tables += [(platform(target), table) for target, table in doc.get("target", {}).items()]
    for condition, table in tables:
        for section in ("dependencies", "build-dependencies", "dev-dependencies"):
            for alias, specification in table.get(section, {}).items():
                spec = specification if isinstance(specification, dict) else {}
                if spec.get("workspace"):
                    inherited = workspace.get("dependencies", {}).get(alias, {})
                    if isinstance(inherited, dict):
                        spec = {**inherited, **spec}
                if spec.get("package", alias) == child:
                    conditions.append(condition)
    return conditions or [None]


def walk(lock, lookup):
    packages = {(p["name"], p["version"]): p for p in lock["package"]}
    by_name = {}
    for key in packages:
        by_name.setdefault(key[0], []).append(key)
    roots = [key for key, pkg in packages.items() if not pkg.get("source")]
    if not roots:
        raise ValueError("Lockfile has no workspace roots")
    pending, reached, false_edges = list(roots), set(), []
    while pending:
        parent = pending.pop()
        if parent in reached:
            continue
        reached.add(parent)
        for dependency in packages[parent].get("dependencies", []):
            parts = dependency.split()
            candidates = by_name.get(parts[0], [])
            if len(parts) > 1:
                candidates = [k for k in candidates if k[1] == parts[1]]
            if not candidates:
                raise ValueError("Unresolved lock dependency: " + dependency)
            conditions = dependency_platforms(lookup.get(parent), parts[0])
            for child in candidates:
                if all(condition is False for condition in conditions):
                    false_edges.append({"parent": list(parent), "child": list(child)})
                else:
                    pending.append(child)
    return reached, false_edges


def collect(evidence, candidate, output):
    cargo = json.loads((evidence / "cargo-notices.json").read_text())
    lookup, verified = {}, []
    for package in cargo["packages"]:
        archive = evidence / package["sourceArchive"]
        if hashlib.sha256(archive.read_bytes()).hexdigest() != package["checksum"]:
            raise ValueError("Registry source checksum mismatch")
        lookup.update(package_manifests(manifests(archive)))
        verified.append(package["checksum"])
    pinned = candidate / "pinned-sources"
    receipts = json.loads((pinned / "pinned-sources.json").read_text())
    for source in receipts["sources"]:
        if source["project"] == "cargo":
            continue  # bundled Cargo has a separate lock, not one of this inventory's roots
        archive = pinned / source["file"]
        if hashlib.sha256(archive.read_bytes()).hexdigest() != source["sha256"]:
            raise ValueError("Pinned source receipt mismatch")
        lookup.update(package_manifests(manifests(archive)))
    current = candidate / "notices/kani/opt/bugsbuddy-toolchain-inventory/kani-cli/Cargo.lock"
    lock_paths = {
        "kani-cli": current,
        "kani-release-source": evidence / "upstream/kani/Cargo.lock",
        "rustup-source": evidence / "upstream/rustup/Cargo.lock",
    }
    for label, archive_name in (("kani-cli", "kani-verifier-0.68.0.crate"),
                                ("kani-release-source", "kani.tar.gz"),
                                ("rustup-source", "rustup.tar.gz")):
        with tarfile.open(pinned / archive_name) as source:
            roots = [m for m in source.getmembers() if m.isfile()
                     and m.name.count("/") == 1 and m.name.endswith("/Cargo.lock")]
            if len(roots) != 1 or source.extractfile(roots[0]).read() != lock_paths[label].read_bytes():
                raise ValueError("Lock inventory differs from pinned original source: " + label)
    locks = {
        "kani-cli": tomllib.loads(current.read_text()),
        "kani-release-source": tomllib.loads((evidence / "upstream/kani/Cargo.lock").read_text()),
        "rustup-source": tomllib.loads((evidence / "upstream/rustup/Cargo.lock").read_text()),
    }
    results, excluded = {}, []
    for label, lock in locks.items():
        reached, edges = walk(lock, lookup)
        results[label] = {"sha256": hashlib.sha256(lock_paths[label].read_bytes()).hexdigest(),
                          "reachable": sorted([list(key) for key in reached]),
                          "platformFalseEdges": edges}
    for package in cargo["packages"]:
        key = [package["name"], package["version"]]
        if all(key not in results[label]["reachable"] for label in package["lockfiles"]):
            excluded.append({"name": package["name"], "version": package["version"],
                             "lockfiles": package["lockfiles"]})
    report = {"schema": "bugsbuddy.conservative-cargo-platform-reachability/1",
              "target": "x86_64-unknown-linux-gnu", "lockfiles": results,
              "platformExcludedPackages": excluded, "verifiedRegistryArchives": len(verified),
              "limitation": "All features/dev/build dependencies are overapproximated. Only false platform edges are removed. Exclusion applies to these lock graphs, not arbitrary copied source or binaries."}
    output.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({"platformExcluded": len(excluded)}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("evidence", type=pathlib.Path)
    parser.add_argument("candidate", type=pathlib.Path)
    parser.add_argument("output", type=pathlib.Path)
    args = parser.parse_args()
    collect(args.evidence, args.candidate, args.output)
