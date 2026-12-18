#!/usr/bin/env python3
"""Create a checksummed offline snapshot of public AEGIS website content.

This tool excludes the Supabase schema/configuration, private submission data, review
reports, secret files and the article source template. It does not deposit the result
into an external preservation network.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SITE = "https://aegis.siteracademynorge.no"
ALLOWED_SUFFIXES = {
    ".html", ".css", ".js", ".svg", ".png", ".jpg", ".jpeg", ".webp",
    ".xml", ".txt", ".json", ".rtf", ".tex"
}
EXCLUDED_PARTS = {
    ".git", ".github", "supabase", "services", "node_modules",
    "__pycache__", ".pytest_cache", "private", "submissions", "reviewer-files"
}
EXCLUDED_FILES = {
    "config.js", "schema.sql", "article-template.html",
    ".env", ".env.local", ".env.production"
}


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def public_site_files(root: Path) -> list[Path]:
    selected = []
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        relative = path.relative_to(root)
        if any(part in EXCLUDED_PARTS for part in relative.parts):
            continue
        if path.name in EXCLUDED_FILES or path.name.startswith(".env"):
            continue
        if path.suffix.lower() in ALLOWED_SUFFIXES or path.name in {"CNAME", "robots.txt"}:
            selected.append(path)
    return sorted(selected, key=lambda item: item.relative_to(root).as_posix())


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "dist" / "aegis-preservation.zip")
    parser.add_argument("--pdf-directory", type=Path,
                        help="Optional directory of already-published PDFs exported by the publisher.")
    args = parser.parse_args()

    try:
        files = public_site_files(ROOT)
        if not files:
            raise ValueError("No public website files were found.")
        entries: dict[str, bytes] = {}
        for path in files:
            relative = path.relative_to(ROOT).as_posix()
            entries[f"website/{relative}"] = path.read_bytes()

        pdf_count = 0
        if args.pdf_directory:
            pdf_root = args.pdf_directory.resolve()
            if not pdf_root.is_dir():
                raise ValueError("--pdf-directory must refer to an existing directory.")
            for path in sorted(pdf_root.rglob("*.pdf")):
                if path.is_file():
                    relative = path.relative_to(pdf_root).as_posix()
                    entries[f"published-pdfs/{relative}"] = path.read_bytes()
                    pdf_count += 1

        article_pages = [
            name for name in entries
            if name.startswith("website/volumes/") and name.endswith("/index.html")
        ]
        info = {
            "package_name": "AEGIS public website preservation snapshot",
            "site": SITE,
            "created_at_utc": datetime.now(timezone.utc).isoformat(),
            "included_public_files": len(files),
            "included_article_landing_pages": len(article_pages),
            "included_published_pdfs": pdf_count,
            "private_submissions_included": False,
            "reviewer_reports_included": False,
            "preservation_status": "offline_export_only_not_deposited_with_an_external_archive"
        }
        hashes = {name: digest(data) for name, data in sorted(entries.items())}
        entries["PACKAGE-INFO.json"] = (json.dumps(info, indent=2) + "\n").encode("utf-8")
        entries["SHA256SUMS.json"] = (json.dumps(hashes, indent=2, sort_keys=True) + "\n").encode("utf-8")
        entries["PRESERVATION-NOTICE.txt"] = (
            "This is an offline preservation export generated from public AEGIS website files.\n"
            "It does not prove or replace enrolment in PKP Preservation Network, CLOCKSS, LOCKSS,\n"
            "Portico or another independent preservation service. Private submissions and\n"
            "reviewer materials are deliberately excluded. Retain this package in an institution-\n"
            "controlled repository and verify SHA256SUMS.json after transfer.\n"
        ).encode("utf-8")

        args.output.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(args.output, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            for name, data in sorted(entries.items()):
                archive.writestr(name, data)
        print(f"Created {args.output}")
        print(f"Public files: {len(files)}; article pages: {len(article_pages)}; published PDFs: {pdf_count}")
        print("No private submissions or reviewer reports were included.")
        print("This package has not been deposited with an external preservation network.")
        return 0
    except (OSError, ValueError, zipfile.BadZipFile) as error:
        print(f"Preservation export failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
