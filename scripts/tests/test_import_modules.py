"""Keep supported series inside their import modules (NFR-MAINT-001)."""

import re
import tomllib
import unittest

from test_outbound_connections import ROOT, read, shipped_sources

ADAPTERS = ROOT / "importer-adapters/src/adapters"
WORKSPACE_CRATE = re.compile(r"^lilly-")
# Test data and one sample row name a series without depending on its module.
SAMPLE_DATA = {
    "backend/src/db/demo.rs",
    "backend/src/db/pwa_fixtures.rs",
    "backend/src/services/collection_transfer.rs",
}


def source_identities():
    """Collect adapter names, source keys, slugs, and hosts from the adapter modules."""
    found = set()
    for module in ADAPTERS.glob("*.rs"):
        if module.stem in ("mod", "example"):
            continue
        code = read(module)
        name = re.search(r'fn name\(&self\) -> [^{]+\{\s*"([^"]+)"', code)
        fields = re.findall(r'\b(?:source_key|allowed_host|series_slug): "([^"]+)"', code)
        if not name or len(fields) < 3:
            raise AssertionError(f"{module.name} does not declare its identity")
        found.update([name[1], *fields])
    return found


def workspace_dependencies(crate):
    manifest = tomllib.loads(read(ROOT / crate / "Cargo.toml"))
    return {name for name in manifest["dependencies"] if WORKSPACE_CRATE.search(name)}


class ImportModuleTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.identities = source_identities()
        cls.core = {
            path: code for path, code in shipped_sources()
            if path.startswith(("backend/src/", "importer-core/src/", "frontend/src/"))
        }

    def test_identities_are_read_from_the_modules(self):
        self.assertLessEqual(
            {"maddrax", "john-sinclair", "maddraxikon", "de.maddraxikon.com"}, self.identities)

    def test_core_code_names_no_supported_series(self):
        for path, code in self.core.items():
            if path in SAMPLE_DATA:
                continue
            with self.subTest(path=path):
                named = {name for name in self.identities
                         if re.search(rf"[\"'`/,]{re.escape(name)}[\"'`/,]", code)}
                self.assertEqual(named, set())

    def test_core_code_uses_no_concrete_adapter(self):
        for path, code in self.core.items():
            with self.subTest(path=path):
                self.assertNotIn("lilly_importer_adapters::adapters", code)

    def test_dependencies_point_from_modules_to_the_contract(self):
        self.assertEqual(workspace_dependencies("importer-core"), set())
        self.assertEqual(workspace_dependencies("importer-adapters"), {"lilly-importer-core"})


if __name__ == "__main__":
    unittest.main()
