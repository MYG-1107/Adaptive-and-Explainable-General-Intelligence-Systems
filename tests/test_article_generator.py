from __future__ import annotations

import importlib.util
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts/create-article-page.py"
SPEC = importlib.util.spec_from_file_location("aegis_article_generator", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)


class ArticleGeneratorTests(unittest.TestCase):
    def setUp(self):
        self.manifest = {
            "manuscript_id": "3b241101-e2bb-4255-8caf-4136c566a962",
            "version_id": "3b241101-e2bb-4255-8caf-4136c566a963",
            "title": "Explainable Systems & Responsible AI",
            "authors": [{"name": "A. Researcher"}, {"name": "B. Scholar"}],
            "affiliations": "Department of Computing, Example University",
            "abstract": "A sufficiently detailed abstract for the article generator test. " * 3,
            "keywords": ["Explainability", "Responsible AI"],
            "volume_number": 1,
            "issue_number": 1,
            "article_slug": "explainable-systems",
            "publication_date": "2026-12-18",
            "first_page": "1",
            "last_page": "12"
        }

    def test_generates_verifiable_indexable_landing_page(self):
        template = MODULE.TEMPLATE.read_text(encoding="utf-8")
        destination, page = MODULE.build_article(
            self.manifest, template, "https://exampleproject.supabase.co"
        )
        self.assertTrue(str(destination).endswith("volumes/v1i1/explainable-systems/index.html"))
        self.assertIn('data-aegis-manuscript-id="3b241101-e2bb-4255-8caf-4136c566a962"', page)
        self.assertIn('name="robots" content="index,follow"', page)
        self.assertIn("https://aegis.siteracademynorge.no/volumes/v1i1/explainable-systems/", page)
        self.assertIn("https://exampleproject.supabase.co/storage/v1/object/public/published-papers/v1-i1/3b241101-e2bb-4255-8caf-4136c566a962-3b241101-e2bb-4255-8caf-4136c566a963.pdf", page)
        self.assertIn("A. Researcher", page)
        self.assertIn("B. Scholar", page)
        self.assertNotIn("REPLACE_WITH_", page)
        self.assertNotIn("YOUR_PROJECT", page)

    def test_rejects_invalid_doi(self):
        template = MODULE.TEMPLATE.read_text(encoding="utf-8")
        invalid = {**self.manifest, "doi": "not-a-doi"}
        with self.assertRaises(ValueError):
            MODULE.build_article(invalid, template, "https://exampleproject.supabase.co")

    def test_rejects_duplicate_or_invalid_article_slug(self):
        template = MODULE.TEMPLATE.read_text(encoding="utf-8")
        invalid = {**self.manifest, "article_slug": "../invalid"}
        with self.assertRaises(ValueError):
            MODULE.build_article(invalid, template, "https://exampleproject.supabase.co")


if __name__ == "__main__":
    unittest.main()
