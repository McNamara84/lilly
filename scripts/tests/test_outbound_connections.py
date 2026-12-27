"""Keep the inventory of outbound connections in step with the shipped code (NFR-PRIV-005)."""

import json
from pathlib import Path
import re
import subprocess
import tomllib
import unittest

ROOT = Path(__file__).resolve().parents[2]
INVENTORY = ROOT / "docs/outbound-connections.md"
URL_HOST = re.compile(r"(?:https?:|[\"'(=])//([a-z0-9-]+(?:\.[a-z0-9-]+)+)", re.IGNORECASE)
# Reserved names never leave the machine; w3.org only appears in XML namespace identifiers.
LOCAL_HOST = re.compile(
    r"(?:^|\.)(?:test|example|invalid|localhost)$|^example\.(?:com|org|net)$|^[\d.]+$|^www\.w3\.org$"
)
NETWORK_CLIENT = re.compile(
    r"\breqwest::(?:Client|get|blocking)\b|\bSmtpTransport\b|\bAsyncSmtpTransport\b"
    r"|\bimport smtplib\b|\bimport http\.client\b|\burllib\.request\b|\bimport requests\b"
)
TEST_MODULE = re.compile(r"^#\[cfg\(test\)\]\n(?:pub(?:\(\w+\))? )?mod \w+ \{", re.MULTILINE)
TEST_FILE = re.compile(r"^#\[cfg\(test\)\]\n(?:pub(?:\(\w+\))? )?mod (\w+);", re.MULTILINE)
TRACKER = re.compile(
    r"analytics|gtag|tag-?manager|matomo|piwik|plausible|posthog|mixpanel|amplitude|segment"
    r"|hotjar|sentry|datadog|newrelic|bugsnag|adsense|doubleclick|facebook|fingerprintjs"
)


def read(path):
    return path.read_text(encoding="utf-8")


def tracked(*patterns):
    listed = subprocess.run(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", *patterns],
        cwd=ROOT, stdout=subprocess.PIPE, check=True,
    ).stdout.decode("utf-8")
    return [ROOT / name for name in listed.splitlines() if (ROOT / name).is_file()]


def shipped_sources():
    """Yield repository path and code of everything that runs in production, without tests."""
    text = {".rs", ".svelte", ".ts", ".js", ".css", ".html", ".svg", ".webmanifest", ".py", ".sh"}
    paths = tracked("backend/src", "importer*/src/*", "frontend/src", "frontend/static", "deploy")
    # Files that the crate only includes under #[cfg(test)].
    test_files = {
        path.parent / f"{name}.rs"
        for path in paths if path.name in {"mod.rs", "lib.rs", "main.rs"}
        for name in TEST_FILE.findall(read(path))
    }
    for path in paths:
        if path.suffix not in text or path in test_files:
            continue
        source = TEST_MODULE.split(read(path), maxsplit=1)[0]
        code = re.sub(r"^\s*(?://|\*|/\*).*$", "", source, flags=re.MULTILINE)
        yield path.relative_to(ROOT).as_posix(), code


def external_hosts(code):
    return {host for host in URL_HOST.findall(code.lower()) if not LOCAL_HOST.search(host)}


def dependencies():
    for path in tracked("*package.json"):
        manifest = json.loads(read(path))
        for section in ("dependencies", "devDependencies", "optionalDependencies"):
            yield from manifest.get(section, {})
    for path in tracked("*Cargo.toml"):
        manifest = tomllib.loads(read(path))
        for section in ("dependencies", "dev-dependencies", "build-dependencies"):
            yield from manifest.get(section, {})


class OutboundConnectionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.documented = set(re.findall(r"`([^`]+)`", read(INVENTORY)))
        cls.sources = dict(shipped_sources())

    def test_only_test_files_are_left_out(self):
        self.assertNotIn("backend/src/services/smtp_test_support.rs", self.sources)
        for shipped in ("backend/src/services/email.rs", "backend/src/services/feedback.rs"):
            self.assertIn(shipped, self.sources)

    def test_detection_covers_remote_resources_and_ignores_local_names(self):
        self.assertEqual(external_hosts('<img src="//cdn.tracker.io/a.png">'), {"cdn.tracker.io"})
        self.assertEqual(external_hosts("fetch('https://API.tracker.io/v1')"), {"api.tracker.io"})
        for local in ("http://localhost/x", "https://lilly.test", "http://127.0.0.1:80", "https://example.org"):
            self.assertEqual(external_hosts(local), set(), local)

    def test_every_external_host_is_documented(self):
        for path, code in self.sources.items():
            with self.subTest(path=path):
                self.assertEqual(external_hosts(code) - self.documented, set())

    def test_documented_hosts_are_still_used(self):
        used = set().union(*(external_hosts(code) for code in self.sources.values()))
        section = read(INVENTORY).split("## Verbindungen des Servers")[1].split("###")[0]
        hosts = set(re.findall(r"`((?:[a-z0-9-]+\.)+(?:com|de))`", section))
        self.assertTrue(hosts)
        self.assertEqual(hosts - used, set())

    def test_every_module_with_a_network_client_is_documented(self):
        modules = {path for path, code in self.sources.items() if NETWORK_CLIENT.search(code)}
        for known in ("backend/src/services/email.rs", "importer-adapters/src/adapters/maddrax.rs",
                      "deploy/scripts/operations.py"):
            self.assertIn(known, modules)
        self.assertEqual(modules - self.documented, set())

    def test_content_security_policy_allows_only_the_own_origin(self):
        config = read(ROOT / "frontend/vite.config.ts")
        directives = re.search(r"directives: \{(.*?)\}", config, re.DOTALL).group(1)
        policy = dict(re.findall(r"'([a-z-]+)': \[([^\]]*)\]", directives))
        self.assertEqual(policy["default-src"], "'self'")
        self.assertEqual(policy["connect-src"], "'self'")
        allowed = {"self", "none", "data:", "blob:", "unsafe-inline"}
        for name, sources in policy.items():
            self.assertLessEqual(set(re.findall(r"'([^']*)'", sources)), allowed, name)

    def test_remote_covers_are_never_rendered(self):
        for path, code in self.sources.items():
            if path.endswith(".svelte"):
                self.assertNotIn("cover_url", code, path)

    def test_no_tracking_or_advertising_dependency(self):
        names = set(dependencies())
        self.assertIn("svelte", names)
        self.assertIn("axum", names)
        self.assertEqual({name for name in names if TRACKER.search(name)}, set())


if __name__ == "__main__":
    unittest.main()
