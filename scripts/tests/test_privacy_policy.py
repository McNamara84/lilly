"""Keep the text of the privacy policy and its version together (NFR-OPS-005)."""

import hashlib
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[2]
CONFIG = ROOT / "backend/src/config.rs"
PAGE = ROOT / "frontend/src/routes/privacy/+page.svelte"

# The version and the text that belongs to it.
REVIEWED = ("2027-01-01",
            "83b84f4714eed1dd075b34b3458b61a55c98e43df2cd81995a7b59633ae86d09")

MESSAGE = """
The privacy policy or its version has changed without the other.
- Members have to agree to the change: raise PRIVACY_POLICY_VERSION in backend/src/config.rs
  and copy both new values into REVIEWED.
- Only the wording was corrected: copy the new text hash into REVIEWED and keep the version.
"""


def current_version(source):
    return re.search(r'pub const PRIVACY_POLICY_VERSION: &str = "([^"]+)";', source).group(1)


def text_hash(page):
    """Identify the visible text; markup and line breaks do not count."""
    text = re.sub(r"<[^>]*>", " ", page.split("</svelte:head>", 1)[1])
    return hashlib.sha256(" ".join(text.split()).encode()).hexdigest()


class PrivacyPolicyTests(unittest.TestCase):
    def test_a_changed_text_needs_a_decision_about_the_version(self):
        actual = (current_version(CONFIG.read_text(encoding="utf-8")),
                  text_hash(PAGE.read_text(encoding="utf-8")))
        self.assertEqual(actual, REVIEWED, MESSAGE)

    def test_only_the_visible_text_counts(self):
        def page(body):
            return f"<script>const a = 1;</script>\n<svelte:head>\n</svelte:head>\n{body}"

        original = text_hash(page("<p>Wir speichern\n\t\tIhre E-Mail.</p>"))
        self.assertEqual(text_hash(page('<p class="mt-2">Wir speichern Ihre\n\tE-Mail.</p>\n')), original)
        self.assertNotEqual(text_hash(page("<p>Wir speichern Ihre Adresse.</p>")), original)


if __name__ == "__main__":
    unittest.main()
