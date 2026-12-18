from __future__ import annotations

import importlib.util
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts/build-crossref-deposit.py"
SPEC = importlib.util.spec_from_file_location("aegis_crossref_deposit", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)

NS = {"c": "http://www.crossref.org/schema/5.4.0"}


class CrossrefDepositTests(unittest.TestCase):
    def setUp(self):
        self.manifest = {
            "doi_prefix": "10.55555",
            "issn": "1234-567X",
            "journal_title": "Journal of Adaptive and Explainable General Intelligence Systems",
            "registrant_name": "Publisher registered with Crossref",
            "depositor_name": "SITER Academy",
            "depositor_email": "service@siteracademynorge.no",
            "article": {
                "doi": "10.55555/aegis.2026.001",
                "title": "Adaptive and Explainable Systems",
                "landing_url": "https://aegis.siteracademynorge.no/volumes/v1i1/adaptive-explainable/",
                "publication_date": "2026-12-18",
                "volume_number": 1,
                "issue_number": 1,
                "first_page": "1",
                "last_page": "12",
                "authors": [
                    {"given_name": "Alex", "surname": "Researcher",
                     "orcid": "https://orcid.org/0000-0002-1825-0097"}
                ]
            }
        }

    def test_builds_parseable_crossref_journal_article_batch(self):
        payload = MODULE.build_deposit(self.manifest)
        root = ET.fromstring(payload)
        self.assertEqual(root.tag, "{http://www.crossref.org/schema/5.4.0}doi_batch")
        self.assertEqual(root.findtext(".//c:doi", namespaces=NS), "10.55555/aegis.2026.001")
        self.assertEqual(root.findtext(".//c:full_title", namespaces=NS),
                         "Journal of Adaptive and Explainable General Intelligence Systems")
        self.assertEqual(root.findtext(".//c:resource", namespaces=NS),
                         "https://aegis.siteracademynorge.no/volumes/v1i1/adaptive-explainable/")
        self.assertEqual(root.findtext(".//c:ORCID", namespaces=NS),
                         "https://orcid.org/0000-0002-1825-0097")
        self.assertEqual(root.findtext(".//c:registrant", namespaces=NS),
                         "Publisher registered with Crossref")

    def test_rejects_unregistered_prefix_or_invalid_doi(self):
        invalid = {**self.manifest, "doi_prefix": "10.99999"}
        with self.assertRaises(ValueError):
            MODULE.build_deposit(invalid)

    def test_requires_registered_issn_format(self):
        invalid = {**self.manifest, "issn": "ISSN-PENDING"}
        with self.assertRaises(ValueError):
            MODULE.build_deposit(invalid)

    def test_requires_a_canonical_https_article_url(self):
        invalid = {**self.manifest, "article": {
            **self.manifest["article"], "landing_url": "http://example.org/article"
        }}
        with self.assertRaises(ValueError):
            MODULE.build_deposit(invalid)


if __name__ == "__main__":
    unittest.main()
