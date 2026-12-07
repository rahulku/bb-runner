"""Offline archive tests; run with python -m unittest discover -s tests -p 'test_*.py'."""
import hashlib
import importlib.util
import io
import json
import pathlib
import tarfile
import tempfile
import unittest
import zipfile

SPEC = importlib.util.spec_from_file_location(
    "candidate_material", pathlib.Path(__file__).parents[1] /
    "scripts/collect-candidate-material.py")
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def tar_bytes(files):
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w") as tar:
        for name, data in files:
            member = tarfile.TarInfo(name)
            member.size = len(data)
            tar.addfile(member, io.BytesIO(data))
    return out.getvalue()


def candidate_zip(destination, corrupt=False):
    files = {}
    for tool in ("kani", "cbmc"):
        blobs = {}

        def blob(data, media):
            if isinstance(data, dict):
                data = json.dumps(data).encode()
            digest = sha(data)
            blobs["blobs/sha256/" + digest] = data
            return {"digest": "sha256:" + digest, "size": len(data), "mediaType": media}

        status = (b"Package: owned\nStatus: install ok installed\nVersion: 1.2-3+b1\n"
                  b"Architecture: amd64\nSource: owned (1.2-3)\n\n")
        first = tar_bytes([
            ("var/lib/dpkg/status", status),
            ("usr/share/doc/owned/old", b"old"),
            ("opt/verifier/LICENSE", b"Owned verifier notice"),
        ])
        second = tar_bytes([
            ("usr/share/doc/owned/new", b"new"),
            # An opaque marker may appear after this layer's new files.
            ("usr/share/doc/owned/.wh..wh..opq", b""),
        ])
        layers = [blob(data, "application/vnd.oci.image.layer.v1.tar")
                  for data in (first, second)]
        config = {"os": "linux", "architecture": "amd64",
                  "rootfs": {"type": "layers",
                             "diff_ids": ["sha256:" + sha(first), "sha256:" + sha(second)]}}
        configuration = blob(config, "application/vnd.oci.image.config.v1+json")
        runtime = blob({"schemaVersion": 2, "config": configuration, "layers": layers},
                       "application/vnd.oci.image.manifest.v1+json")
        nested = blob({"schemaVersion": 2, "manifests": [runtime]},
                      "application/vnd.oci.image.index.v1+json")
        index = json.dumps({"schemaVersion": 2, "manifests": [nested]}).encode()
        files[tool + ".oci.tar"] = tar_bytes([("index.json", index), *blobs.items()])
        files[tool + "-oci-identity.json"] = json.dumps({
            "manifest": runtime["digest"], "config": configuration["digest"]}).encode()
        files[tool + "-installed.json"] = json.dumps([{
            "RootFS": {"Type": "layers", "Layers": config["rootfs"]["diff_ids"]}}]).encode()
    checksums = "".join(sha(data) + "  " + name + "\n" for name, data in files.items())
    if corrupt:
        files["kani-installed.json"] = b"tampered"
    with zipfile.ZipFile(destination, "w") as zipped:
        for name, data in files.items():
            zipped.writestr(name, data)
        zipped.writestr("SHA256SUMS", checksums)


class CandidateMaterialTests(unittest.TestCase):
    def test_paths_are_not_allowed_to_escape(self):
        for name in ("../outside", "/absolute", "x/../../outside", r"x\outside"):
            with self.assertRaises(ValueError):
                MODULE.safe_name(name)

    def test_nested_indexes_whiteouts_and_source_versions(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = pathlib.Path(temporary)
            candidate_zip(root / "candidate.zip")
            MODULE.collect(root / "candidate.zip", root / "out")
            data = json.loads((root / "out/candidate-material.json").read_text())
            self.assertFalse(data["redistributionApproved"])
            for tool in ("kani", "cbmc"):
                image = data["images"][tool]
                self.assertEqual(image["packages"][0]["sourceVersion"], "1.2-3")
                self.assertNotIn("usr/share/doc/owned/old", image["retainedFiles"])
                self.assertIn("usr/share/doc/owned/new", image["retainedFiles"])
                self.assertIn("opt/verifier/LICENSE", image["retainedFiles"])
                self.assertFalse((root / "out/notices" / tool /
                                  "usr/share/doc/owned/old").exists())

    def test_modified_candidate_is_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = pathlib.Path(temporary)
            candidate_zip(root / "candidate.zip", corrupt=True)
            with self.assertRaisesRegex(ValueError, "Checksum mismatch"):
                MODULE.collect(root / "candidate.zip", root / "out")

    def test_payload_comparison_retains_missing_files_without_claiming_acceptance(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = pathlib.Path(temporary)
            candidate_zip(root / "candidate.zip")
            reference = root / "reference.json"
            reference.write_text(json.dumps({"components": [
                {"tool": "kani", "path": "/opt/verifier/LICENSE",
                 "sha256": sha(b"Owned verifier notice")},
                {"tool": "kani", "path": "/usr/bin/not-present", "sha256": "0" * 64},
            ]}))
            MODULE.collect(root / "candidate.zip", root / "out", reference)
            data = json.loads((root / "out/candidate-material.json").read_text())
            comparison = data["images"]["kani"]["referencedPayloadComparison"]
            self.assertEqual(comparison["matchedFiles"], 1)
            self.assertEqual(comparison["expectedFiles"], 2)
            self.assertEqual(comparison["mismatchedOrMissing"][0]["actual"], None)
            self.assertFalse(data["redistributionApproved"])


if __name__ == "__main__":
    unittest.main()
