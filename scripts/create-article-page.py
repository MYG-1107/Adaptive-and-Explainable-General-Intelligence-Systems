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
import xml.etree.ElementTree as ET
from datetime import date
from pathlib import Path
from urllib.parse import urlencode, urlparse
from urllib.request import Request, urlopen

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


def build_article(manifest: dict, template: str, supabase_url: str, *, allow_existing: bool = False) -> tuple[Path, str]:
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

    description = (title + " — " + abstract).strip()
    description = description[:290].rstrip()
    result = result.replace(
        'content="Article landing page template for AEGIS. Replace every placeholder before publication."',
        f'content="{html.escape(description, quote=True)}"'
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
    if f'data-aegis-pdf-url="{pdf_url}"' not in result:
        raise ValueError("The article page is missing its verifiable PDF URL marker.")
    if f'href="{pdf_url}"' not in result or f'href="{landing_url}"' not in result:
        raise ValueError("The article page does not contain the required canonical and PDF URLs.")
    if 'content="noindex,nofollow"' not in result or 'id="article-pending"' not in result or 'id="main"' not in result:
        raise ValueError("The generated article must remain hidden and noindex until publication succeeds.")

    destination = ROOT / landing_path / "index.html"
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists() and not allow_existing:
        raise FileExistsError(f"Refusing to overwrite existing article page: {destination.relative_to(ROOT)}")
    return destination, result


def activate_article(destination: Path, staged_html: str) -> str:
    manuscript_match = re.search(r'data-aegis-manuscript-id="([^"]+)"', staged_html)
    pdf_match = re.search(r'data-aegis-pdf-url="([^"]+)"', staged_html)
    canonical_match = re.search(r'<link rel="canonical" href="([^"]+)"', staged_html)
    if not manuscript_match or not pdf_match or not canonical_match:
        raise ValueError("Staged article is missing its manuscript, PDF or canonical URL markers.")
    if 'content="noindex,nofollow"' not in staged_html:
        raise ValueError("Article is not in the expected hidden noindex state.")
    if 'id="article-pending"' not in staged_html or 'id="main"' not in staged_html:
        raise ValueError("Article draft does not contain the expected pending and final sections.")

    result = staged_html.replace('content="noindex,nofollow"', 'content="index,follow"', 1)
    result, pending_count = re.subn(
        r'<main\b[^>]*id="article-pending"[^>]*>.*?</main>', "", result, count=1, flags=re.I | re.S
    )
    result, main_count = re.subn(
        r'(<main\b[^>]*id="main"[^>]*)\s+hidden(?=[\s>])', r'\1', result, count=1, flags=re.I
    )
    result, link_count = re.subn(
        r'(<a\b[^>]*data-aegis-public-pdf-link\b[^>]*)\s+hidden(?=[\s>])',
        r'\1', result, count=1, flags=re.I
    )
    if (pending_count, main_count, link_count) != (1, 1, 1):
        raise ValueError("Could not safely reveal the article content and PDF link.")
    if 'content="noindex,nofollow"' in result or 'content="index,follow"' not in result:
        raise ValueError("Final search indexing metadata could not be verified.")

    sitemap_path = ROOT / "sitemap.xml"
    tree = ET.parse(sitemap_path)
    root = tree.getroot()
    namespace = root.tag.partition("}")[0].lstrip("{")
    prefix = f"{{{namespace}}}" if namespace else ""
    landing_url = canonical_match.group(1)
    known = {(item.text or "").strip() for item in root.findall(f".//{prefix}loc")}
    if landing_url not in known:
        url_node = ET.SubElement(root, f"{prefix}url")
        ET.SubElement(url_node, f"{prefix}loc").text = landing_url
        ET.SubElement(url_node, f"{prefix}lastmod").text = date.today().isoformat()
        ET.SubElement(url_node, f"{prefix}changefreq").text = "yearly"
        ET.SubElement(url_node, f"{prefix}priority").text = "0.5"
    if namespace:
        ET.register_namespace("", namespace)
    ET.indent(tree, space="  ")
    tree.write(sitemap_path, encoding="utf-8", xml_declaration=True)
    destination.write_text(result, encoding="utf-8")
    return landing_url


def verify_published_record(supabase_url: str, anon_key: str, destination: Path, staged_html: str) -> None:
    if not anon_key or "YOUR_" in anon_key or len(anon_key) < 30:
        raise ValueError("Set SUPABASE_ANON_KEY to the public project key before article activation.")
    pdf_match = re.search(r'data-aegis-pdf-url="([^"]+)"', staged_html)
    if not pdf_match:
        raise ValueError("Staged article does not identify its exact immutable PDF URL.")
    pdf_url = pdf_match.group(1)
    marker = "/storage/v1/object/public/published-papers/"
    if marker not in pdf_url:
        raise ValueError("Article PDF URL is not in the public published-papers bucket.")
    pdf_path = pdf_url.split(marker, 1)[1]
    landing_path = destination.parent.relative_to(ROOT).as_posix().rstrip("/") + "/"

    query = urlencode({
        "landing_path": "eq." + landing_path,
        "pdf_path": "eq." + pdf_path,
        "is_published": "eq.true",
        "select": "id,landing_path,pdf_path,is_published"
    })
    request = Request(
        supabase_url.rstrip("/") + "/rest/v1/published_articles?" + query,
        headers={"apikey": anon_key, "Authorization": "Bearer " + anon_key, "Accept": "application/json"}
    )
    try:
        with urlopen(request, timeout=15) as response:
            rows = json.loads(response.read().decode("utf-8"))
    except Exception as error:
        raise ValueError("Supabase did not confirm a public publication record. The article remains hidden.") from error

    if not isinstance(rows, list) or len(rows) != 1:
        raise ValueError("No single published database record matches this article landing page and PDF path.")
    row = rows[0]
    if row.get("landing_path") != landing_path or row.get("pdf_path") != pdf_path or row.get("is_published") is not True:
        raise ValueError("The Supabase publication record does not match the staged article metadata.")

    pdf_request = Request(pdf_url, method="HEAD")
    try:
        with urlopen(pdf_request, timeout=15) as response:
            if response.status != 200 or "application/pdf" not in response.headers.get("Content-Type", ""):
                raise ValueError("The public PDF URL is not returning an application/pdf response.")
    except Exception as error:
        raise ValueError("The immutable public PDF is not reachable. The article remains hidden.") from error


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, help="JSON publication metadata manifest approved by the editorial office.")
    parser.add_argument("--supabase-url", default=os.environ.get("SUPABASE_URL", ""))
    parser.add_argument("--supabase-anon-key", default=os.environ.get("SUPABASE_ANON_KEY", ""))
    parser.add_argument("--template", type=Path, default=TEMPLATE)
    parser.add_argument("--activate", action="store_true",
                        help="Reveal the staged article and add it to sitemap.xml after the publication transaction succeeds.")
    args = parser.parse_args()
    try:
        manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
        template = args.template.read_text(encoding="utf-8")
        destination, html_page = build_article(
            manifest, template, args.supabase_url, allow_existing=args.activate
        )
        if args.activate:
            staged_html = destination.read_text(encoding="utf-8")
            verify_published_record(args.supabase_url, args.supabase_anon_key, destination, staged_html)
            landing_url = activate_article(destination, staged_html)
            print(f"Verified published record and public PDF; activated {landing_url} and added it to sitemap.xml.")
            print("Commit the activated article page and sitemap update through a pull request.")
        else:
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_text(html_page, encoding="utf-8")
            print(f"Created hidden draft {destination.relative_to(ROOT)}")
            print("Commit and deploy this draft before running the admin publication action. After the immutable PDF and database record are published, rerun with --activate.")
        return 0
    except (OSError, json.JSONDecodeError, ValueError, FileExistsError, ET.ParseError) as error:
        print(f"Article page operation failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
