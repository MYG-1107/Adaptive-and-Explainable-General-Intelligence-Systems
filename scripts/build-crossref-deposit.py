#!/usr/bin/env python3
"""Build a Crossref journal-article deposit XML file from approved publication metadata.

This tool does not submit a deposit or mint identifiers. The publisher must be a
Crossref member (or use an authorised sponsoring member) and must supply a registered
ISSN, its assigned DOI prefix and a working article landing page.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import xml.etree.ElementTree as ET
from datetime import date, datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

CROSSREF_NS = "http://www.crossref.org/schema/5.4.0"
XSI_NS = "http://www.w3.org/2001/XMLSchema-instance"
ET.register_namespace("", CROSSREF_NS)
ET.register_namespace("xsi", XSI_NS)


def add(parent: ET.Element, name: str, value: str | None) -> ET.Element:
    element = ET.SubElement(parent, f"{{{CROSSREF_NS}}}{name}")
    if value:
        element.text = value
    return element


def required(data: dict, key: str) -> str:
    value = data.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"'{key}' is required.")
    return value.strip()


def build_deposit(data: dict) -> bytes:
    prefix = required(data, "doi_prefix")
    if not re.fullmatch(r"10\.[0-9]{4,9}", prefix):
        raise ValueError("doi_prefix must be the registered Crossref prefix, e.g. 10.12345.")
    issn = required(data, "issn")
    if not re.fullmatch(r"[0-9]{4}-[0-9]{3}[0-9Xx]", issn):
        raise ValueError("issn must be a registered eight-character ISSN in 1234-567X form.")
    journal_title = required(data, "journal_title")
    registrant = required(data, "registrant_name")
    depositor = required(data, "depositor_name")
    depositor_email = required(data, "depositor_email")
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", depositor_email):
        raise ValueError("depositor_email must be a valid email address.")

    article = data.get("article")
    if not isinstance(article, dict):
        raise ValueError("'article' must be an object.")
    doi = required(article, "doi").lower()
    if not doi.startswith(prefix + "/") or not re.fullmatch(r"10\.[0-9]{4,9}/\S+", doi):
        raise ValueError("Article DOI must begin with the supplied registered DOI prefix.")
    title = required(article, "title")
    landing_url = required(article, "landing_url")
    parsed = urlparse(landing_url)
    if parsed.scheme != "https" or parsed.hostname != "aegis.siteracademynorge.no":
        raise ValueError("landing_url must be the canonical HTTPS AEGIS article page.")
    try:
        publication_date = date.fromisoformat(required(article, "publication_date"))
    except ValueError as error:
        raise ValueError("publication_date must use YYYY-MM-DD.") from error

    volume = str(article.get("volume_number", "")).strip()
    issue = str(article.get("issue_number", "")).strip()
    if not volume.isdigit() or not issue.isdigit() or int(volume) < 1 or int(issue) < 1:
        raise ValueError("volume_number and issue_number must be positive integers.")
    first_page = str(article.get("first_page", "")).strip()
    last_page = str(article.get("last_page", "")).strip()
    for value in (first_page, last_page):
        if value and not re.fullmatch(r"[0-9]{1,6}", value):
            raise ValueError("Page numbers must be numeric.")
    if first_page and last_page and int(last_page) < int(first_page):
        raise ValueError("last_page cannot be earlier than first_page.")

    authors = article.get("authors")
    if not isinstance(authors, list) or not authors:
        raise ValueError("At least one structured author (given_name and surname) is required.")

    timestamp = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
    root = ET.Element(
        f"{{{CROSSREF_NS}}}doi_batch",
        {
            "version": "5.4.0",
            f"{{{XSI_NS}}}schemaLocation": f"{CROSSREF_NS} http://www.crossref.org/schema/deposit/crossref5.4.0.xsd"
        }
    )
    head = add(root, "head", None)
    add(head, "doi_batch_id", str(data.get("batch_id") or f"aegis-{doi.replace('/', '-')}-{timestamp}"))
    add(head, "timestamp", timestamp)
    depositor_node = add(head, "depositor", None)
    add(depositor_node, "depositor_name", depositor)
    add(depositor_node, "email_address", depositor_email)
    add(head, "registrant", registrant)

    body = add(root, "body", None)
    journal = add(body, "journal", None)
    journal_metadata = add(journal, "journal_metadata", None)
    journal_metadata.set("language", "en")
    add(journal_metadata, "full_title", journal_title)
    issn_node = add(journal_metadata, "issn", issn)
    issn_node.set("media_type", "electronic")

    journal_issue = add(journal, "journal_issue", None)
    # Crossref schema sequence: publication_date, journal_volume, then issue.
    date_node = add(journal_issue, "publication_date", None)
    date_node.set("media_type", "online")
    add(date_node, "year", str(publication_date.year))
    add(date_node, "month", f"{publication_date.month:02d}")
    add(date_node, "day", f"{publication_date.day:02d}")
    volume_node = add(journal_issue, "journal_volume", None)
    add(volume_node, "volume", volume)
    add(journal_issue, "issue", issue)

    journal_article = add(journal, "journal_article", None)
    journal_article.set("publication_type", "full_text")
    titles = add(journal_article, "titles", None)
    add(titles, "title", title)
    contributors = add(journal_article, "contributors", None)
    for index, author in enumerate(authors):
        if not isinstance(author, dict):
            raise ValueError("Each author must be an object.")
        given_name = required(author, "given_name")
        surname = required(author, "surname")
        person = add(contributors, "person_name", None)
        person.set("contributor_role", "author")
        person.set("sequence", "first" if index == 0 else "additional")
        add(person, "given_name", given_name)
        add(person, "surname", surname)
        orcid = str(author.get("orcid") or "").strip()
        if orcid:
            if not re.fullmatch(r"https://orcid\.org/[0-9]{4}-[0-9]{4}-[0-9]{4}-[0-9]{3}[0-9X]", orcid):
                raise ValueError(f"Invalid ORCID URL: {orcid}")
            add(person, "ORCID", orcid)

    article_date = add(journal_article, "publication_date", None)
    article_date.set("media_type", "online")
    add(article_date, "year", str(publication_date.year))
    add(article_date, "month", f"{publication_date.month:02d}")
    add(article_date, "day", f"{publication_date.day:02d}")
    if first_page or last_page:
        pages = add(journal_article, "pages", None)
        if first_page:
            add(pages, "first_page", first_page)
        if last_page:
            add(pages, "last_page", last_page)
    doi_data = add(journal_article, "doi_data", None)
    add(doi_data, "doi", doi)
    add(doi_data, "resource", landing_url)

    ET.indent(root, space="  ")
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        metadata = json.loads(args.manifest.read_text(encoding="utf-8"))
        xml = build_deposit(metadata)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_bytes(xml)
        print(f"Created Crossref deposit XML: {args.output}")
        print("Review the XML against Crossref's current schema and submit it only using the authorised member account.")
        return 0
    except (OSError, json.JSONDecodeError, ValueError) as error:
        print(f"Crossref XML not created: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
