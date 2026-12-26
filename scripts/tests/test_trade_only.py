"""LILLY only supports swapping issues: no prices, sales, or payments anywhere (TA-006)."""

import json
import re
import unittest

from test_outbound_connections import ROOT, dependencies, read, shipped_sources, tracked

MONETARY = {
    "price", "prices", "pricing", "currency", "currencies", "cost", "costs", "amount", "value",
    "worth", "money", "monetary", "fee", "fees", "discount", "sale", "sales", "sell", "seller",
    "buy", "buyer", "purchase", "purchases", "bid", "bids", "auction", "auctions", "cart",
    "checkout", "orders", "invoice", "invoices", "commission", "commissions", "pay", "paid",
    "payment", "payments", "payout", "payouts", "refund", "refunds", "iban", "paypal",
}
PAYMENT_PROVIDER = re.compile(
    r"stripe|paypal|braintree|adyen|mollie|klarna|square|razorpay|payone|shopify|snipcart|medusa"
    r"|checkout|payment"
)
COMMERCE_WORDING = re.compile(
    r"\b(?:(?:ver)?kauf\w*|\w*preis\w*|warenkorb\w*|bezahl\w*|(?:an|ein)?zahlung\w*|bestell\w*"
    r"|rechnung\w*|versandkosten|provision\w*|gebühr\w*|auktion\w*|gebot\w*"
    r"|price\w*|buy\w*|sell(?:er)?|purchase\w*|checkout|payment\w*|paypal)\b|€|\bEUR\b",
    re.IGNORECASE,
)
# The browser payment API stays disabled, and the privacy policy rules out selling data.
ALLOWED_WORDING = ("payment=()", "LILLY verkauft keine personenbezogenen Daten")


def monetary_words(name):
    words = re.findall(r"[a-z]+", re.sub(r"([a-z])([A-Z])", r"\1_\2", name).lower())
    return MONETARY.intersection(words)


def contract_names(node):
    """Yield every path, parameter, schema, and property name of an OpenAPI document."""
    if isinstance(node, dict):
        for key, value in node.items():
            if key in ("paths", "properties", "schemas") and isinstance(value, dict):
                yield from value
            elif key == "name" and isinstance(value, str):
                yield value
            yield from contract_names(value)
    elif isinstance(node, list):
        for value in node:
            yield from contract_names(value)


class TradeOnlyTests(unittest.TestCase):
    def test_detection_recognizes_monetary_names_and_commerce_wording(self):
        for name in ("asking_price", "askingPrice", "/api/v1/me/orders", "PaymentRequest"):
            self.assertTrue(monetary_words(name), name)
        for name in ("sort_order", "condition_grade", "/api/v1/me/trade-offers"):
            self.assertFalse(monetary_words(name), name)
        for text in ("Jetzt kaufen", "Wunschpreis", "5 €", "In den Warenkorb"):
            self.assertTrue(COMMERCE_WORDING.search(text), text)
        for text in ("Noch keine Tauschangebote.", "Tausch vorschlagen", "Europe/Berlin"):
            self.assertFalse(COMMERCE_WORDING.search(text), text)

    def test_api_contract_has_no_monetary_names(self):
        names = set(contract_names(json.loads(read(ROOT / "docs/openapi.json"))))
        self.assertIn("condition_grade", names)
        self.assertIn("/api/v1/me/trade-offers", names)
        self.assertEqual({name for name in names if monetary_words(name)}, set())

    def test_database_has_no_monetary_names(self):
        for migration in tracked("backend/migrations/*.sql"):
            sql = re.sub(r"--.*|'(?:[^']|'')*'", "", read(migration))
            names = set(re.findall(r"[A-Za-z_]+", sql)) - {"VALUE", "VALUES"}
            with self.subTest(migration=migration.name):
                self.assertEqual({name for name in names if monetary_words(name)}, set())

    def test_no_payment_provider_dependency(self):
        found = {name for name in dependencies() if PAYMENT_PROVIDER.search(name)}
        self.assertEqual(found, set())

    def test_application_offers_no_buying_or_selling(self):
        for path, code in shipped_sources():
            if path.startswith("deploy/"):
                continue
            for allowed in ALLOWED_WORDING:
                code = code.replace(allowed, "")
            with self.subTest(path=path):
                self.assertEqual(COMMERCE_WORDING.findall(code), [])


if __name__ == "__main__":
    unittest.main()
