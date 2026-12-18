from __future__ import annotations

import io
import unittest

import pikepdf

from app import sanitize_pdf


def make_pdf(*, author: str | None = None, active_action: bool = False) -> bytes:
    pdf = pikepdf.Pdf.new()
    pdf.add_blank_page(page_size=(612, 792))
    if author:
        pdf.docinfo["/Author"] = author
    if active_action:
        pdf.Root["/OpenAction"] = pikepdf.Name("/Launch")
    output = io.BytesIO()
    pdf.save(output)
    return output.getvalue()


class PdfSanitisationTests(unittest.TestCase):
    def test_strips_personal_metadata_and_keeps_pdf_valid(self):
        original = make_pdf(author="Hidden Author")
        cleaned = sanitize_pdf(original)
        self.assertTrue(cleaned.startswith(b"%PDF-"))
        self.assertIn(b"%%EOF", cleaned[-2048:])
        with pikepdf.open(io.BytesIO(cleaned)) as pdf:
            self.assertEqual(len(pdf.docinfo), 0)
            self.assertNotIn("/Metadata", pdf.Root)

    def test_rejects_active_launch_actions(self):
        with self.assertRaises(Exception):
            sanitize_pdf(make_pdf(active_action=True))

    def test_rejects_non_pdf_input(self):
        with self.assertRaises(Exception):
            sanitize_pdf(b"not a PDF document")

    def test_rejects_oversized_input(self):
        with self.assertRaises(Exception):
            sanitize_pdf(b"%PDF-" + (b"0" * (15 * 1024 * 1024 + 1)))


if __name__ == "__main__":
    unittest.main()
