#!/usr/bin/env python3
"""Create a complete static AEGIS article page from an approved publication manifest.

This prepares a pull-request-ready article landing page. It does not publish PDFs,
register a DOI, or make a manuscript public by itself.
"""
from __future__ import annotations

import argparse
import html
import json
import os
import re
import sys
from datetime import date
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
TEMPLATE = ROOT / "volumes/v1i1/article-template.html"
SITE_URL = "https://aegis.siteracademynorge.no"


def required_string(data: dict, key: str) -> str:
    value = data.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"Manifest field '{key}' must be a non-empty string.")
    return value.strip()


def safe_slug(value: str, field: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,79}", value):
        raise ValueError(f"{field} must be a 1–80 character URL-safe slug.")
    return value


def build_article(manifest: dict, template: str, supabase_url: str) -> tuple[Path, str]:
    manuscript_id = required_string(manifest, "manuscript_id")
    version_id = required_string(manifest, "version_id")
    try:
        manuscript_id = str(__import__("uuid").UUID(manuscript_id))
        version_id = str(__import__("uuid").UUID(version_id))
    except ValueError as error:
        raise ValueError("manuscript_id and version_id must be valid UUIDs.") from error

    title = required_string(manifest, "title")
    abstract = required_string(manifest, "abstract")
    authors = manifest.get("authors")
    if not isinstance(authors, list) or not authors:
        raise ValueError("Provide at least one author in the 'authors' array.")
    author_names = []
    for author in authors:
        if not isinstance(author, dict) or not isinstance(author.get("name"), str) or not author["name"].strip():
            raise ValueError("Every author must have a non-empty name.")
        author_names.append(author["name"].strip())
    authors_display = "; ".join(author_names)
    keywords = manifest.get("keywords")
    if not isinstance(keywords, list) or not 1 <= len(keywords) <= 20:
        raise ValueError("Provide between 1 and 20 article keywords.")
    keywords = [str(item).strip() for item in keywords]
    if any(not item or len(item) > 60 for item in keywords):
        raise ValueError("Each keyword must contain 1–60 characters.")

    volume_number = int(manifest.get("volume_number", 0))
    issue_number = int(manifest.get("issue_number", 0))
    if volume_number < 1 or issue_number < 1:
        raise ValueError("volume_number and issue_number must be positive integers.")
    volume_slug = safe_slug(str(manifest.get("volume_slug") or f"v{volume_number}i{issue_number}"), "volume_slug")
    article_slug = safe_slug(required_string(manifest, "article_slug"), "article_slug")

    try:
        published = date.fromisoformat(required_string(manifest, "publication_date"))
    except ValueError as error:
        raise ValueError("publication_date must use YYYY-MM-DD.") from error

    first_page = str(manifest.get("first_page", "")).strip()
    last_page = str(manifest.get("last_page", "")).strip()
    for value in (first_page, last_page):
        if value and not re.fullmatch(r"[0-9]{1,6}", value):
            raise ValueError("Page numbers must be positive integers.")
    if first_page and last_page and int(last_page) < int(first_page):
        raise ValueError("last_page cannot be earlier than first_page.")
    page_range = f"{first_page}–{last_page}" if first_page and last_page else (first_page or "")

    doi = str(manifest.get("doi") or "").strip()
    if doi and not re.fullmatch(r"10\.[0-9]{4,9}/\S+", doi):
        raise ValueError("doi must be a valid DOI string, or be omitted until registered.")

    base = supabase_url.rstrip("/")
    parsed = urlparse(base)
    if parsed.scheme != "https" or not parsed.netloc or "YOUR-PROJECT" in base:
        raise ValueError("Provide the real HTTPS SUPABASE_URL. A placeholder URL is not accepted.")
    landing_path = f"volumes/{volume_slug}/{article_slug}/"
    landing_url = f"{SITE_URL}/{landing_path}"
    pdf_path = f"v{volume_number}-i{issue_number}/{manuscript_id}-{version_id}.pdf"
    pdf_url = f"{base}/storage/v1/object/public/published-papers/{pdf_path}"

    result = template
    author_meta = "\n  ".join(
        f'<meta name="citation_author" content="{html.escape(name, quote=True)}">'
        for name in author_names
    )
    result = re.sub(
        r'  <meta name="citation_author" content="REPLACE_WITH_AUTHOR_ONE">\n  <meta name="citation_author" content="REPLACE_WITH_AUTHOR_TWO">',
        "  " + author_meta,
        result,
        count=1
    )

    replacements = {
        "REPLACE_WITH_ARTICLE_TITLE": html.escape(title, quote=True),
        "REPLACE_WITH_AUTHOR_LIST_AND_AFFILIATIONS": html.escape(
            authors_display + (f" · {str(manifest.get('affiliations','')).strip()}" if manifest.get("affiliations") else "")
        ),
        "REPLACE_WITH_DOI": html.escape(doi, quote=True),
        "REPLACE_WITH_PUBLIC_PDF_URL": html.escape(pdf_url, quote=True),
        "REPLACE_WITH_MANUSCRIPT_ID": manuscript_id,
        "REPLACE_WITH_CITATION": html.escape(authors_display) + f" ({published.year}). " +
            html.escape(title) + f". <em>AEGIS: Adaptive and Explainable General Intelligence Systems, {volume_number}</em>" +
            f"({issue_number})" + (f", {page_range}" if page_range else "") +
            (f". DOI: {html.escape(doi)}." if doi else ". DOI registration pending."),
        "REPLACE_WITH_PUBLICATION_DATE": published.isoformat(),
        "REPLACE_WITH_KEYWORDS": html.escape("; ".join(keywords)),
        "REPLACE_WITH_ABSTRACT": html.escape(abstract),
    }
    for token, value in replacements.items():
        result = result.replace(token, value)

    result = result.replace("content=\"noindex,nofollow\"", "content=\"index,follow\"")
    result = result.replace(
        'content="https://YOUR_PROJECT.supabase.co/storage/v1/object/public/published-papers/REPLACE_WITH_PDF.pdf"',
        f'content="{html.escape(pdf_url, quote=True)}"'
    )
    result = result.replace('content="YYYY/MM/DD"', f'content="{published.strftime("%Y/%m/%d")}"')
    result = result.replace('content="1"', f'content="{volume_number}"', 1)
    result = result.replace('content="1"', f'content="{issue_number}"', 1)
    if first_page:
        result = result.replace('content="1"', f'content="{first_page}"', 1)
    if last_page:
        result = result.replace('content="12"', f'content="{last_page}"', 1)
    result = result.replace('href="https://aegis.siteracademynorge.no/volumes/v1i1/REPLACE_WITH_SLUG/"',
                            f'href="{landing_url}"')
    result = result.replace("<p class=\"abstract\">Replace this text with the final, author-approved abstract. It should accurately summarise the research question, methods, main findings, and limitations.</p>",
                            f'<p class="abstract">{html.escape(abstract)}</p>')
    result = result.replace("<p><strong>Keywords:</strong> replace; with; article; keywords</p>",
                            f'<p><strong>Keywords:</strong> {html.escape("; ".join(keywords))}</p>')
    result = result.replace("<dd>YYYY-MM-DD</dd>", f"<dd>{published.isoformat()}</dd>", 1)
    if page_range:
        result = result.replace("<dd>1–12</dd>", f"<dd>{html.escape(page_range)}</dd>", 1)
    result = result.replace("REPLACE_WITH_CITATION", replacements["REPLACE_WITH_CITATION"])
    result = result.replace("To be assigned", html.escape(doi) if doi else "Registration pending")
    if doi:
        result = result.replace('content="REPLACE_WITH_DOI"', f'content="{html.escape(doi, quote=True)}"')

    if "REPLACE_WITH_" in result or "YOUR_PROJECT" in result or "noindex,nofollow" in result:
        leftovers = sorted(set(re.findall(r"REPLACE_WITH_[A-Z0-9_]+|YOUR_PROJECT|noindex,nofollow", result)))
        raise ValueError("Article page still contains unresolved publication placeholders: " + ", ".join(leftovers))
    if f'data-aegis-manuscript-id="{manuscript_id}"' not in result:
        raise ValueError("The article page is missing its verifiable manuscript marker.")
    if f'href="{pdf_url}"' not in result or f'href="{landing_url}"' not in result:
        raise ValueError("The article page does not contain the required canonical and PDF URLs.")

    destination = ROOT / landing_path / "index.html"
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists():
        raise FileExistsError(f"Refusing to overwrite existing article page: {destination.relative_to(ROOT)}")
    return destination, result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, help="JSON publication metadata manifest approved by the editorial office.")
    parser.add_argument("--supabase-url", default=os.environ.get("SUPABASE_URL", ""))
    parser.add_argument("--template", type=Path, default=TEMPLATE)
    args = parser.parse_args()
    try:
        manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
        template = args.template.read_text(encoding="utf-8")
        destination, html_page = build_article(manifest, template, args.supabase_url)
        destination.write_text(html_page, encoding="utf-8")
        print(f"Created {destination.relative_to(ROOT)}")
        print("Commit this new page through a pull request. After Pages deploys, use the Admin Dashboard publication action to verify and release its PDF and database record.")
        return 0
    except (OSError, json.JSONDecodeError, ValueError, FileExistsError) as error:
        print(f"Article page not created: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
