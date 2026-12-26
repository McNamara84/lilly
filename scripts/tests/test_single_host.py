"""The production stack runs on one ordinary Docker host and survives restarts (NFR-OPS-001)."""

import re
import unittest

from test_outbound_connections import ROOT, read

COMPOSE = read(ROOT / "deploy/docker-compose.production.yml")
RUNBOOK = read(ROOT / "docs/server-deployment.md")


def entries(section):
    """Map the entries of a top-level section to their indented blocks."""
    body = re.search(rf"^{section}:\n((?:(?:[ #].*)?\n)+)", COMPOSE, re.MULTILINE)[1]
    parts = re.split(r"^  ([a-z_]+):\n", body, flags=re.MULTILINE)
    return dict(zip(parts[1::2], parts[2::2]))


def mounts(service):
    block = re.search(r"^    volumes:\n((?:      - .+\n)+)", service, re.MULTILINE)
    return re.findall(r"- (.+?):(/[^:\n]*)", block[1]) if block else []


class SingleHostTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.services = entries("services")
        cls.volumes = set(entries("volumes"))

    def test_every_service_restarts_and_reports_its_health(self):
        self.assertEqual(set(self.services), {"db", "backend", "frontend", "caddy"})
        for name, service in self.services.items():
            with self.subTest(service=name):
                self.assertIn("\n    restart: unless-stopped\n", service)
                self.assertIn("\n    healthcheck:\n", service)

    def test_persistent_data_lives_outside_the_containers(self):
        stores = {target: source for service in self.services.values()
                  for source, target in mounts(service)}
        self.assertEqual(
            {path: stores.get(path) for path in ("/var/lib/mysql", "/media", "/data-transfer", "/data")},
            {"/var/lib/mysql": "db_data", "/media": "media_data",
             "/data-transfer": "transfer_data", "/data": "caddy_data"})
        self.assertIn("/shared/erasure-ledger", stores["/erasure-ledger"])
        self.assertEqual({name for name in stores.values() if name.isidentifier()}, self.volumes)

    def test_runbook_documents_requirements_services_and_volumes(self):
        section = RUNBOOK.split("### Host requirements")[1].split("### First installation")[0]
        for resource in ("CPU", "Memory", "Free disk space", "Operating system"):
            self.assertRegex(section, rf"\| {resource} \| [^|]+ \| [^|]+ \|")
        documented = set(re.findall(r"`([a-z_]+)`", section))
        self.assertLessEqual(set(self.services) | self.volumes, documented)


if __name__ == "__main__":
    unittest.main()
