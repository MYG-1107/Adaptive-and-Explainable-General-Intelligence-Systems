#!/usr/bin/env python3
"""Repository-wide static checks for the AEGIS GitHub Pages site."""

from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit
import re
import sys
import xml.etree.ElementTree as ET

ROOT = Path(".").resolve()
DOMAIN = "https://aegis.siteracademynorge.no"
LEGACY_REDIRECTS = {
    "aims-scope.html", "archives.html", "editorial-board.html",
    "guidelines.html", "portal.html"
}
TEMPLATE = "volumes/v1i1/article-template.html"
OLD_EMAIL = "siteracademynorge@gmail.com"
NEW_EMAIL = "service@siteracademynorge.no"


class PageParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.ids = []
        self.references = []
        self.anchors = []
        self.duplicate_id_errors = []
        self.images_missing_alt = []
        self.controls_missing_label = []
        self.labels_for = set()
        self.label_depth = 0
        self.controls = []
        self.title = ""
        self.in_title = False
        self.description = False
        self.viewport = False
        self.canonical_count = 0
        self.noindex = False
        self.h1_count = 0
        self.blank_targets_missing_rel = []
        self.nav_toggles = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            self.ids.append(attrs["id"])
        if tag == "title":
            self.in_title = True
        if tag == "h1":
            self.h1_count += 1
        if tag == "meta":
            name = (attrs.get("name") or "").lower()
            if name == "description" and attrs.get("content", "").strip():
                self.description = True
            elif name == "viewport":
                self.viewport = True
            elif name == "robots" and "noindex" in (attrs.get("content") or "").lower():
                self.noindex = True
        if tag == "link" and "canonical" in (attrs.get("rel") or "").lower().split():
            self.canonical_count += 1

        if tag == "label":
            self.label_depth += 1
            if attrs.get("for"):
                self.labels_for.add(attrs["for"])

        if tag == "img" and "alt" not in attrs:
            self.images_missing_alt.append(attrs.get("src", "(no src)"))

        if tag in {"a", "area"} and attrs.get("href") is not None:
            self.anchors.append(attrs["href"])
            if attrs.get("target", "").lower() == "_blank":
                rel = set((attrs.get("rel") or "").lower().split())
                if not {"noopener", "noreferrer"} & rel:
                    self.blank_targets_missing_rel.append(attrs["href"])

        ref_attrs = []
        if tag in {"script", "img", "source", "iframe", "audio", "video"} and attrs.get("src"):
            ref_attrs.append(attrs["src"])
        if tag == "link" and attrs.get("href") and "canonical" not in (attrs.get("rel") or "").lower():
            ref_attrs.append(attrs["href"])
        for ref in ref_attrs:
            self.references.append(ref)

        if tag in {"input", "select", "textarea"}:
            kind = (attrs.get("type") or "text").lower()
            if kind not in {"hidden", "submit", "button", "reset", "image"} and attrs.get("aria-hidden") != "true":
                self.controls.append({
                    "id": attrs.get("id"),
                    "aria_label": attrs.get("aria-label"),
                    "aria_labelledby": attrs.get("aria-labelledby"),
                    "wrapped": self.label_depth > 0
                })

        if tag == "button" and "nav-toggle" in (attrs.get("class") or "").split():
            self.nav_toggles.append(attrs)

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False
        elif tag == "label" and self.label_depth:
            self.label_depth -= 1

    def handle_data(self, data):
        if self.in_title:
            self.title += data

    def finalize(self, page):
        counts = Counter(self.ids)
        self.duplicate_id_errors = [key for key, count in counts.items() if count > 1]
        for control in self.controls:
            labelled = (
                (control["id"] and control["id"] in self.labels_for)
                or control["wrapped"]
                or bool(control["aria_label"])
                or bool(control["aria_labelledby"])
            )
            if not labelled:
                self.controls_missing_label.append(control["id"] or "(control without id)")


def resolve_local(path, ref):
    """Resolve a local URL path to a tracked repository file."""
    parts = urlsplit(ref)
    if parts.scheme or parts.netloc:
        return None
    raw = unquote(parts.path)
    if not raw:
        return None
    if raw.startswith("/"):
        candidate = (ROOT / raw.lstrip("/")).resolve()
    else:
        candidate = (ROOT / path.parent / raw).resolve()
    try:
        candidate.relative_to(ROOT)
    except ValueError:
        return "__OUTSIDE_REPOSITORY__"
    if candidate.is_dir() or raw.endswith("/"):
        candidate = candidate / "index.html"
    if candidate.is_file():
        return candidate
    if not candidate.suffix:
        directory_index = candidate / "index.html"
        if directory_index.is_file():
            return directory_index
        html_page = candidate.with_suffix(".html")
        if html_page.is_file():
            return html_page
    return None


def main():
    failures = []
    warnings = []
    pages = sorted(ROOT.rglob("*.html"))
    for page in pages:
        relative = page.relative_to(ROOT).as_posix()
        content = page.read_text(encoding="utf-8")
        parser = PageParser()
        parser.feed(content)
        parser.close()
        parser.finalize(page)

        for ref in parser.references:
            if relative == TEMPLATE:
                continue  # The article template uses intentional URL placeholders.
            parsed_ref = urlsplit(ref)
            if parsed_ref.scheme or parsed_ref.netloc or ref.startswith(("data:", "blob:")):
                continue
            resolved = resolve_local(page, ref)
            if resolved is None:
                failures.append(f"{relative}: missing local file reference {ref}")
            elif resolved == "__OUTSIDE_REPOSITORY__":
                failures.append(f"{relative}: local reference escapes repository: {ref}")

        for href in parser.anchors:
            if relative == TEMPLATE:
                continue  # Template links include placeholders replaced for each published article.
            if not href:
                continue
            parsed = urlsplit(href)
            if parsed.scheme or parsed.netloc or href.startswith(("mailto:", "tel:", "javascript:")):
                continue
            target_path = parsed.path
            if not target_path:
                target_page = page
            else:
                target_page = resolve_local(page, target_path)
                if target_page == "__OUTSIDE_REPOSITORY__":
                    failures.append(f"{relative}: anchor escapes repository: {href}")
                    continue
                if target_page is None:
                    failures.append(f"{relative}: broken local link {href}")
                    continue
            if parsed.fragment:
                target_html = target_page.read_text(encoding="utf-8", errors="replace")
                ids = set(re.findall(r'\bid=["\']([^"\']+)["\']', target_html, flags=re.I))
                if parsed.fragment not in ids:
                    failures.append(f"{relative}: missing anchor target {href}")

        if parser.duplicate_id_errors:
            failures.append(f"{relative}: duplicate IDs: {', '.join(parser.duplicate_id_errors)}")
        if parser.images_missing_alt:
            failures.append(f"{relative}: images missing alt text: {', '.join(parser.images_missing_alt)}")
        if parser.controls_missing_label:
            failures.append(f"{relative}: form controls missing labels: {', '.join(parser.controls_missing_label)}")
        if parser.blank_targets_missing_rel:
            failures.append(f"{relative}: target=_blank link missing noopener/noreferrer: {', '.join(parser.blank_targets_missing_rel)}")
        if parser.nav_toggles:
            for toggle in parser.nav_toggles:
                controlled = toggle.get("aria-controls")
                if not toggle.get("aria-expanded") or not controlled or controlled not in parser.ids:
                    failures.append(f"{relative}: responsive navigation toggle has incomplete ARIA wiring")

        is_template = relative == TEMPLATE
        is_legacy_redirect = relative in LEGACY_REDIRECTS
        if not is_template and not is_legacy_redirect:
            if not parser.title.strip():
                failures.append(f"{relative}: missing page title")
            if not parser.viewport:
                failures.append(f"{relative}: missing viewport metadata")
            if not parser.description:
                failures.append(f"{relative}: missing meta description")
            if parser.h1_count != 1:
                failures.append(f"{relative}: expected exactly one H1, found {parser.h1_count}")
            if not parser.noindex and parser.canonical_count != 1:
                failures.append(f"{relative}: expected one canonical link, found {parser.canonical_count}")

        if relative in LEGACY_REDIRECTS and not parser.noindex:
            failures.append(f"{relative}: legacy redirect must be noindex")

    # Check local CSS url(...) references.
    for css in ROOT.rglob("*.css"):
        content = css.read_text(encoding="utf-8")
        for match in re.finditer(r"url\(\s*(['\"]?)(.*?)\1\s*\)", content, flags=re.I):
            ref = match.group(2).strip()
            if not ref or ref.startswith(("data:", "blob:", "http:", "https:", "#")):
                continue
            resolved = resolve_local(css, ref)
            if resolved is None or resolved == "__OUTSIDE_REPOSITORY__":
                failures.append(f"{css.relative_to(ROOT).as_posix()}: missing CSS asset {ref}")

    # Sitemap paths must resolve to real, published HTML routes.
    sitemap = ROOT / "sitemap.xml"
    if sitemap.exists():
        try:
            xml = ET.parse(sitemap)
            for loc in xml.findall(".//{*}loc"):
                url = (loc.text or "").strip()
                path = urlsplit(url).path
                target = resolve_local(sitemap, path)
                if target is None:
                    failures.append(f"sitemap.xml: URL has no matching page: {url}")
        except ET.ParseError as error:
            failures.append(f"sitemap.xml: invalid XML: {error}")

    # Keep the public contact address consistent across user-facing code and documentation.
    text_files = [
        *ROOT.rglob("*.html"), *ROOT.rglob("*.js"), *ROOT.rglob("*.md"),
        *ROOT.rglob("*.yml"), *ROOT.rglob("*.yaml")
    ]
    for file in text_files:
        relative = file.relative_to(ROOT).as_posix()
        if relative.startswith("node_modules/"):
            continue
        if OLD_EMAIL in file.read_text(encoding="utf-8", errors="replace"):
            failures.append(f"{relative}: old SITER Academy contact address remains")

    config = (ROOT / "assets/js/config.js").read_text(encoding="utf-8")
    if "YOUR-PROJECT-REF" in config or "YOUR_SUPABASE_ANON_PUBLIC_KEY" in config:
        warnings.append("Supabase configuration is still using placeholders; authenticated portal workflows need the real public project URL/key and deployed backend.")

    # The journal chrome is maintained consistently on every public journal route.
    expected_journal_nav = [
        "/aims-scope/", "/editorial-board/", "/guidelines/", "/archives/",
        "/submission-system/", "/portal/", "/contact/"
    ]
    journal_pages = [
        page for page in pages
        if not page.relative_to(ROOT).as_posix().startswith("first-symposium-2027/")
        and page.relative_to(ROOT).as_posix() not in LEGACY_REDIRECTS
        and page.relative_to(ROOT).as_posix() not in {TEMPLATE, "404.html"}
    ]
    for page in journal_pages:
        relative = page.relative_to(ROOT).as_posix()
        content = page.read_text(encoding="utf-8")
        header_match = re.search(
            r'<header\b(?=[^>]*class=["\'][^"\']*\bsite-header\b[^"\']*["\'])[^>]*>(.*?)</header>',
            content, flags=re.I | re.S
        )
        footer_match = re.search(
            r'<footer\b(?=[^>]*class=["\'][^"\']*\bsite-footer\b[^"\']*["\'])[^>]*>(.*?)</footer>',
            content, flags=re.I | re.S
        )
        if not header_match:
            failures.append(f"{relative}: missing shared journal header")
        else:
            nav_match = re.search(r'<nav\b[^>]*id=["\']primary-nav["\'][^>]*>(.*?)</nav>', header_match.group(1), flags=re.I | re.S)
            nav_links = re.findall(r'<a\b[^>]*href=["\']([^"\']+)["\']', nav_match.group(1), flags=re.I) if nav_match else []
            if nav_links != expected_journal_nav:
                failures.append(f"{relative}: journal navigation is not the standard seven-link menu")
            if not re.search(r'aria-controls=["\']primary-nav["\']', header_match.group(1)):
                failures.append(f"{relative}: mobile navigation toggle does not control primary-nav")
        if not footer_match:
            failures.append(f"{relative}: missing shared journal footer")
        else:
            footer = footer_match.group(1)
            columns = re.findall(r'class=["\']footer-grid-column\b', footer)
            if len(columns) != 4:
                failures.append(f"{relative}: footer must contain exactly four consistent content columns")
            for href in ("/privacy/", "/image-credits/", "/portal/", "#top"):
                if f'href="{href}"' not in footer and f"href='{href}'" not in footer:
                    failures.append(f"{relative}: shared footer is missing {href}")

    privacy_page = ROOT / "privacy/index.html"
    if not privacy_page.is_file():
        failures.append("privacy/index.html: missing public privacy and data-protection notice")
    else:
        privacy_content = privacy_page.read_text(encoding="utf-8")
        for required_text in (
            "FormSubmit.co", "30 days", "Wikimedia Commons",
            "local storage", "placeholder-only", "service@siteracademynorge.no"
        ):
            if required_text.lower() not in privacy_content.lower():
                failures.append(f"privacy/index.html: notice is missing disclosure: {required_text}")
    portal_page = ROOT / "portal/index.html"
    if portal_page.is_file():
        portal_content = portal_page.read_text(encoding="utf-8")
        if "/privacy/" not in portal_content:
            failures.append("portal/index.html: Editorial Board application does not link to the privacy notice")
    pages_workflow = ROOT / ".github/workflows/pages.yml"
    if pages_workflow.is_file() and "needs: validate" not in pages_workflow.read_text(encoding="utf-8"):
        failures.append(".github/workflows/pages.yml: Pages deployment is not gated by the full validation workflow")
    validate_workflow = ROOT / ".github/workflows/validate.yml"
    if validate_workflow.is_file() and "workflow_call:" not in validate_workflow.read_text(encoding="utf-8"):
        failures.append(".github/workflows/validate.yml: validation workflow is not reusable by the deployment workflow")

    portal_script = ROOT / "assets/js/portal.js"
    if portal_script.is_file() and 'params.get("mode") === "reset-password"' not in portal_script.read_text(encoding="utf-8"):
        failures.append("assets/js/portal.js: password-reset redirect has no password-update handler")
    reviewer_script = ROOT / "assets/js/reviewer.js"
    if reviewer_script.is_file():
        reviewer_content = reviewer_script.read_text(encoding="utf-8")
        for marker in ("latestRoundByManuscript", ".maybeSingle()", "Review round"):
            if marker not in reviewer_content:
                failures.append(f"assets/js/reviewer.js: missing reviewer-round protection: {marker}")
    admin_function = ROOT / "supabase/functions/admin-manage/index.ts"
    if admin_function.is_file():
        admin_function_content = admin_function.read_text(encoding="utf-8")
        if '.delete().eq("manuscript_id", manuscriptId);' in admin_function_content:
            failures.append("admin-manage: reviewer reassignment deletes previous round history without preserving rounds")
        if "public_profile: false" not in admin_function_content:
            failures.append("admin-manage: editorial approval must not automatically make a profile public")
    schema_file = ROOT / "supabase/schema.sql"
    if schema_file.is_file():
        schema_content = schema_file.read_text(encoding="utf-8")
        if "max(current_round.round_number)" not in schema_content:
            failures.append("supabase/schema.sql: reviewer access is not limited to the latest assigned round")
        if "as $function$" not in schema_content or "$function$;" not in schema_content:
            failures.append("supabase/schema.sql: latest-round access helper has an invalid SQL function delimiter")
        if "m.status='Under Review'" not in schema_content:
            failures.append("supabase/schema.sql: reviewer submissions are not restricted to the active review status")
        if "reviews.round_number" not in schema_content or "current_round.round_number" not in schema_content:
            failures.append("supabase/schema.sql: reviewer submissions are not restricted to the latest review round")
    decision_function = ROOT / "supabase/functions/editorial-decision/index.ts"
    if decision_function.is_file():
        decision_content = decision_function.read_text(encoding="utf-8")
        for marker in ("Under Review", "submittedReviewerIds", "currentAssignments.some", "Email provider request failed."):
            if marker not in decision_content:
                failures.append(f"editorial-decision: missing review-completion/email-failure safeguard: {marker}")

    production_migration = ROOT / "supabase/migrations/20261218130000_production_readiness.sql"
    if not production_migration.is_file():
        failures.append("Supabase production-readiness migration is missing")
    else:
        migration_content = production_migration.read_text(encoding="utf-8")
        for marker in (
            "submit_manuscript_with_version", "submit_manuscript_revision",
            "assign_reviewers_atomic", "record_editorial_decision_atomic",
            "publish_accepted_manuscript_atomic", "current_reviewer_count < 2",
            "published_pdf_admin_upload_immutable", "manuscript_status_history",
            "admin_audit_log", "notification_queue", "manuscript_file_scans"
        ):
            if marker not in migration_content:
                failures.append(f"production migration is missing safeguard: {marker}")

    reviewer_coi_migration = ROOT / "supabase/migrations/20261218150000_reviewer_coi_declarations.sql"
    if not reviewer_coi_migration.is_file():
        failures.append("Reviewer COI migration is missing")
    else:
        coi_content = reviewer_coi_migration.read_text(encoding="utf-8")
        for marker in ("declare_reviewer_conflict", "no_conflict", "reviewer_conflicts", "round_number"):
            if marker not in coi_content:
                failures.append(f"Reviewer COI migration is missing: {marker}")

    admin_function = ROOT / "supabase/functions/admin-manage/index.ts"
    if admin_function.is_file():
        admin_content = admin_function.read_text(encoding="utf-8")
        for marker in ("assign_reviewers_atomic", "publish_accepted_manuscript_atomic",
                       "upsert: false", "data-aegis-manuscript-id", "published-papers"):
            if marker not in admin_content:
                failures.append(f"admin-manage is missing publication/reviewer safeguard: {marker}")
        if "upsert: true" in admin_content:
            failures.append("admin-manage must never overwrite an existing public PDF")
        if 'Access-Control-Allow-Origin": "*"' in admin_content:
            failures.append("admin-manage must not use wildcard CORS")

    author_script = ROOT / "assets/js/author.js"
    if author_script.is_file():
        author_content = author_script.read_text(encoding="utf-8")
        for marker in ("scan-manuscript", "submit_manuscript_with_version",
                       "submit_manuscript_revision", "Point-by-point response",
                       "manuscript_status_history", "is_current"):
            if marker not in author_content:
                failures.append(f"author workflow is missing scan/revision/history safeguard: {marker}")

    reviewer_script = ROOT / "assets/js/reviewer.js"
    if reviewer_script.is_file():
        reviewer_content = reviewer_script.read_text(encoding="utf-8")
        for marker in ("declare_reviewer_conflict", "no_conflict",
                       "Conflict declared — review closed", "has_assignment"):
            if marker not in reviewer_content:
                failures.append(f"reviewer workflow is missing COI/access safeguard: {marker}")

    scanner = ROOT / "supabase/functions/scan-manuscript/index.ts"
    if scanner.is_file():
        scanner_content = scanner.read_text(encoding="utf-8")
        for marker in ("PDF_SECURITY_SERVICE_URL", "PDF_SECURITY_SERVICE_TOKEN",
                       "X-PDF-Scan-Status", "metadata_sanitized", "SHA-256",
                       "The upload was removed"):
            if marker not in scanner_content:
                failures.append(f"scan-manuscript is missing fail-closed safeguard: {marker}")

    notification_worker = ROOT / "supabase/functions/process-notification-queue/index.ts"
    if notification_worker.is_file():
        notification_content = notification_worker.read_text(encoding="utf-8")
        for marker in ("claim_notification_batch", "dead_letter", "next_attempt_at",
                       "NOTIFICATION_CRON_SECRET", "RESEND_API_KEY"):
            if marker not in notification_content:
                failures.append(f"notification processor is missing retry/audit safeguard: {marker}")

    shared_cors = ROOT / "supabase/functions/_shared/cors.ts"
    if shared_cors.is_file() and 'Access-Control-Allow-Origin": "*"' in shared_cors.read_text(encoding="utf-8"):
        failures.append("Shared Edge Function CORS must use the configured origin allowlist")

    article_generator = ROOT / "scripts/create-article-page.py"
    if article_generator.is_file():
        generator_content = article_generator.read_text(encoding="utf-8")
        for marker in ("data-aegis-manuscript-id", "index,follow",
                       "SUPABASE_URL", "Refusing to overwrite existing article page"):
            if marker not in generator_content:
                failures.append(f"article generator is missing publication metadata safeguard: {marker}")

    pages_workflow = ROOT / ".github/workflows/pages.yml"
    if pages_workflow.is_file():
        deploy_content = pages_workflow.read_text(encoding="utf-8")
        for marker in ("SUPABASE_URL", "SUPABASE_ANON_KEY", "render-public-config.py", "_site"):
            if marker not in deploy_content:
                failures.append(f"Pages deployment is missing secure config/artifact step: {marker}")

    if not (ROOT / "404.html").is_file():
        failures.append("404.html: missing custom not-found page")

    if failures:
        print(f"Static site audit failed with {len(failures)} issue(s):")
        for item in failures:
            print(f" - {item}")
        for item in warnings:
            print(f"WARNING: {item}")
        return 1

    print(f"Static site audit passed: {len(pages)} HTML files, local links/assets, anchors, form labels, image alt text, metadata, sitemap and contact email.")
    for item in warnings:
        print(f"WARNING: {item}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
