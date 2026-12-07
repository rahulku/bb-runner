import importlib.util
import pathlib
import unittest


def load(name):
    spec = importlib.util.spec_from_file_location(
        name, pathlib.Path(__file__).parents[1] / "scripts" / (name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


GRAPH = load("cargo-notice-reachability")
SOURCES = load("collect-os-sources")
CLIENT = load("collect-bundled-client-sources")


class SourceMaterialTests(unittest.TestCase):
    def test_cargo_sys_label_is_git2_not_libgit2_sys(self):
        lock = {"package": [
            {"name": "git2", "version": "0.21.0"},
            {"name": "libgit2-sys", "version": "0.18.7+1.9.6"}]}
        runtime, gaps = CLIENT.compare_runtime(
            lock, "libgit2: 1.9.6 (sys:0.21.0 vendored)")
        self.assertEqual(gaps, [])
        self.assertEqual(runtime["printedSysPackage"], "git2")
        self.assertEqual(runtime["git2CrateVersion"], "0.21.0")
        self.assertEqual(runtime["versionComparison"], "matched")
        for text, component in [
            ("libgit2: 1.9.6 (sys:0.22.0 vendored)", "git2"),
            ("libgit2: 1.9.5 (sys:0.21.0 vendored)", "libgit2"),
        ]:
            runtime, gaps = CLIENT.compare_runtime(lock, text)
            self.assertEqual(runtime["versionComparison"], "mismatched")
            self.assertEqual([g["component"] for g in gaps], [component])
        for broken in ({"package": []}, {"package": lock["package"] * 2}):
            with self.assertRaises(ValueError):
                CLIENT.compare_runtime(broken, "libgit2: 1.9.6 (sys:0.21.0 vendored)")
        with self.assertRaises(ValueError):
            CLIENT.compare_runtime(lock, "no retained version")

    def test_platform_cfgs_are_conservative(self):
        for condition, expected in [
            ("cfg(unix)", True), ("cfg(windows)", False),
            ('cfg(target_os = "macos")', False),
            ('cfg(any(target_os = "macos", target_os = "linux"))', True),
            ('cfg(all(unix, not(target_os = "macos")))', True),
            ('cfg(not(feature = "unknown"))', None),
            ('cfg(all(windows, feature = "unknown"))', False),
            ('cfg(not(something ? unknown))', None),
            ("cfg (windows)", False), ("unknown-target-format?", None),
            ("i686-pc-windows-gnu", False), ("x86_64-unknown-linux-gnu", True),
        ]:
            self.assertIs(GRAPH.platform(condition), expected, condition)

    def test_unknown_metadata_does_not_prove_exclusion(self):
        self.assertEqual(GRAPH.dependency_platforms(None, "child"), [None])
        lock = {"package": [
            {"name": "root", "version": "1", "dependencies": ["child"]},
            {"name": "child", "version": "1", "source": "registry"}]}
        reached, _ = GRAPH.walk(lock, {})
        self.assertIn(("child", "1"), reached)
        lookup = {("root", "1"): (
            {"target": {'cfg(windows)': {"dependencies": {"child": "1"}}}}, {}, "hash")}
        reached, edges = GRAPH.walk(lock, lookup)
        self.assertNotIn(("child", "1"), reached)
        self.assertEqual(len(edges), 1)

    def test_exact_descriptor_and_safe_file_names(self):
        descriptor = ("Source: owned\nVersion: 1:2.0-1\nChecksums-Sha256:\n "
                      + "a" * 64 + " 12 owned.tar.xz\n")
        self.assertEqual(SOURCES.source_files(descriptor, "owned", "1:2.0-1"),
                         [("owned.tar.xz", 12, "a" * 64)])
        for text, source, version in [
            (descriptor, "other", "1:2.0-1"),
            (descriptor, "owned", "2.0-1"),
            (descriptor.replace("owned.tar.xz", "../outside"), "owned", "1:2.0-1"),
            (descriptor.replace(" 12 ", " -1 "), "owned", "1:2.0-1"),
        ]:
            with self.assertRaises(ValueError):
                SOURCES.source_files(text, source, version)


if __name__ == "__main__":
    unittest.main()
