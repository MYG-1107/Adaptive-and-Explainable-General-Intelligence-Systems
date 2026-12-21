#!/usr/bin/env python3
"""Repository-wide static checks for the AEGIS GitHub Pages site."""

from collections import Counter
import json
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit
import re
import sys
import xml.etree.ElementTree as ET

ROOT = Path(".").resolve()
DOMAIN = "https://aegis.siteracademynorge.no"
GENERATED_DIRECTORIES = {"node_modules", ".git", "lib", ".firebase", ".cache"}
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
    pages = sorted(
        page for page in ROOT.rglob("*.html")
        if not any(part in GENERATED_DIRECTORIES for part in page.relative_to(ROOT).parts)
        and not (
            page.parent == ROOT
            and re.fullmatch(r"google[a-f0-9]+\.html", page.name)
            and page.read_text(encoding="utf-8").strip() == f"google-site-verification: {page.name}"
        )
    )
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
        if any(part in GENERATED_DIRECTORIES for part in css.relative_to(ROOT).parts):
            continue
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
        if any(part in {"node_modules", ".git", "lib"} for part in file.relative_to(ROOT).parts):
            continue
        if OLD_EMAIL in file.read_text(encoding="utf-8", errors="replace"):
            failures.append(f"{relative}: old SITER Academy contact address remains")

    config = (ROOT / "assets/js/config.js").read_text(encoding="utf-8")
    if "YOUR-PROJECT-REF" in config or "YOUR_SUPABASE_ANON_PUBLIC_KEY" in config:
        warnings.append("Legacy Supabase portal modules remain intentionally unconfigured while the Firebase dashboard migration is in progress.")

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
            if "footer-identity-column" not in footer:
                failures.append(f"{relative}: compact footer is missing publisher identity")
            for href in ("/privacy/", "#top"): 
                if f'href="{href}"' not in footer and f"href='{href}'" not in footer:
                    failures.append(f"{relative}: shared footer is missing essential link {href}")

    homepage = ROOT / "index.html"
    folder_27 = ROOT / "27"
    for image_number in range(1, 13):
        image_path = folder_27 / f"{image_number}.jpg"
        if not image_path.is_file() or image_path.stat().st_size == 0:
            failures.append(f"27/{image_number}.jpg: required Folder 27 background image is missing or empty")

    if homepage.is_file():
        homepage_content = homepage.read_text(encoding="utf-8")
        hero_topics = {
            "explainable-ai": "2.jpg",
            "ai-cybersecurity": "4.jpg",
            "ai-healthcare": "5.jpg",
            "intelligent-systems": "6.jpg"
        }
        for topic in hero_topics:
            if f'data-hero-topic="{topic}"' not in homepage_content:
                failures.append(f"index.html: missing homepage hero image topic {topic}")

    hero_styles = (ROOT / "assets/css/style.css").read_text(encoding="utf-8")
    for image_name in ("2.jpg", "4.jpg", "5.jpg", "6.jpg"):
        if f'/27/{image_name}' not in hero_styles:
            failures.append(f"assets/css/style.css: missing Folder 27 homepage background {image_name}")
    if "aegisHeroImageFlow" not in hero_styles:
        failures.append("assets/css/style.css: homepage hero image sequence animation is missing")
    if "/27/" not in hero_styles or "--page-cover-image" not in hero_styles:
        failures.append("assets/css/style.css: journal page cover image treatment is missing")
    if "portal-shell" not in hero_styles or "portal-background-image" not in hero_styles:
        failures.append("assets/css/style.css: portal page photo background treatment is missing")
    journal_script = (ROOT / "assets/js/site.js").read_text(encoding="utf-8")
    if 'hero.dataset.backgroundAsset = imageUrl' not in journal_script:
        failures.append("assets/js/site.js: direct journal banner photo mapping is missing")
    for required_slug, required_image in {
        "editorial-board": "11.jpg",
        "guidelines": "2.jpg",
        "archives": "9.jpg",
        "submission-system": "8.jpg",
        "contact": "1.jpg",
        "accessibility": "6.jpg",
        "publication-ethics": "4.jpg",
        "open-access": "5.jpg",
        "image-credits": "10.jpg"
    }.items():
        if f'"{required_slug}": "{required_image}"' not in journal_script:
            failures.append(f"assets/js/site.js: missing Folder 27 mapping for {required_slug}")

    symposium_styles = (ROOT / "assets/css/symposium.css").read_text(encoding="utf-8")
    symposium_script = (ROOT / "assets/js/symposium.js").read_text(encoding="utf-8")
    if "--page-cover-image" not in symposium_styles or 'const imageUrl="/27/"+selectedFile' not in symposium_script:
        failures.append("symposium pages are not using local Folder 27 backgrounds")

    site_script = (ROOT / "assets/js/site.js").read_text(encoding="utf-8")
    for href in ("/privacy/", "/terms/", "/accessibility/", "/publication-ethics/", "/open-access/", "/image-credits/", "/contact/"):
        if href not in site_script:
            failures.append(f"assets/js/site.js: compact footer is missing essential link {href}")
    symposium_script = (ROOT / "assets/js/symposium.js").read_text(encoding="utf-8")
    for href in ("/privacy/", "/terms/", "/accessibility/", "/publication-ethics/", "/open-access/", "/image-credits/", "/first-symposium-2027/contact/", "/"):
        if href not in symposium_script:
            failures.append(f"assets/js/symposium.js: compact footer is missing essential link {href}")
    privacy_page = ROOT / "privacy/index.html"
    if not privacy_page.is_file():
        failures.append("privacy/index.html: missing public privacy and data-protection notice")
    else:
        privacy_content = privacy_page.read_text(encoding="utf-8")
        for required_text in (
            "FormSubmit.co", "30 days", "Wikimedia Commons",
            "local storage", "placeholder-only", "service@siteracademynorge.no",
            "Cloud Firestore", "reCAPTCHA Enterprise", "eur3", "editorialApplications",
            "Cloud Storage", "appointment-acceptance document"
        ):
            if required_text.lower() not in privacy_content.lower():
                failures.append(f"privacy/index.html: notice is missing disclosure: {required_text}")

    # Appointment acceptance is distinct from an initial editorial-board application.
    application_page = ROOT / "apply-for-editorial-board/index.html"
    if application_page.is_file():
        application_content = application_page.read_text(encoding="utf-8")
        for marker in (
            'href="/editorial%20board%20member%20acknowlegdement.docx" download',
            'id="app-acknowledgement-upload-field"',
            'id="app-acknowledgement-document"',
            'Formal invitation received — accepted',
            'type="file"'
        ):
            if marker not in application_content:
                failures.append(f"apply-for-editorial-board: missing acknowledgement document feature: {marker}")
        if "Applicants who are applying independently" not in application_content:
            failures.append("apply-for-editorial-board: appointment acknowledgement must be distinguished from a self-initiated application")
        for internal_copy in ("Cloud Firestore", "Firebase App Check", "Until that function is deployed", "automatic acknowledgement email is not sent"):
            if internal_copy.lower() in application_content.lower():
                failures.append(f"apply-for-editorial-board: technical backend status should not appear in applicant-facing copy: {internal_copy}")

    application_script = ROOT / "assets/js/editorial-application.js"
    if application_script.is_file():
        application_js = application_script.read_text(encoding="utf-8")
        if "Your application has been received successfully!" not in application_js:
            failures.append("editorial-application.js: friendly application success alert is missing")
        for internal_detail in ("reference number is", "Automatic email delivery will begin once"):
            if internal_detail.lower() in application_js.lower():
                failures.append(f"editorial-application.js: applicant-facing confirmation exposes internal status: {internal_detail}")
        for marker in ("acknowledgementDocumentStatus", "FIREBASE_STORAGE_APP_CHECK_ENFORCED", "uploadBytes"):
            if marker not in application_js:
                failures.append(f"editorial-application.js: conditional acknowledgement upload is missing {marker}")

    storage_rules_file = ROOT / "storage.rules"
    if storage_rules_file.is_file():
        storage_content = storage_rules_file.read_text(encoding="utf-8")
        for marker in (
            "match /editorialApplications/{uploadId}/{fileName}",
            "allow create: if request.resource != null",
            'request.resource.metadata.documentPurpose == "editorial-board-member-appointment-acknowledgement"',
            "request.resource.size <= 10 * 1024 * 1024",
            "allow read: if isAdmin();",
            "allow update, delete: if false;"
        ):
            if marker not in storage_content:
                failures.append(f"storage.rules: appointment acknowledgement upload lacks protection: {marker}")

    firestore_rules_file = ROOT / "firestore.rules"
    if firestore_rules_file.is_file():
        firestore_content = firestore_rules_file.read_text(encoding="utf-8")
        for marker in (
            "acknowledgementDocumentPath",
            "acknowledgementDocumentContentType",
            "acknowledgementDocumentSizeBytes",
            "data.invitationStatus == \"Formal invitation received — accepted\"",
            "data.acknowledgementDocumentStatus == \"uploaded\""
        ):
            if marker not in firestore_content:
                failures.append(f"firestore.rules: appointment acknowledgement metadata validation is missing {marker}")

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
        for marker in ("record_editorial_decision_as_admin", "authorEmail", "Email provider request failed."):
            if marker not in decision_content:
                failures.append(f"editorial-decision: missing transactional decision/email safeguard: {marker}")

    # Editorial workflow must enforce the two-reviewer minimum in both the UI
    # and privileged server/database paths. UI checks alone are not sufficient.
    admin_ui = ROOT / "assets/js/admin.js"
    admin_edge = ROOT / "supabase/functions/admin-manage/index.ts"
    migration = ROOT / "supabase/migrations/20261218_01_editorial_workflow_hardening.sql"
    if admin_ui.is_file() and "ids.length !== 2" not in admin_ui.read_text(encoding="utf-8"):
        failures.append("admin.js: reviewer assignment UI does not require exactly two reviewers")
    if admin_edge.is_file():
        edge_content = admin_edge.read_text(encoding="utf-8")
        if "reviewerIds.length !== 2" not in edge_content or "assign_reviewers_as_admin" not in edge_content:
            failures.append("admin-manage: privileged assignment endpoint does not enforce the two-reviewer RPC")
    if migration.is_file():
        migration_content = migration.read_text(encoding="utf-8")
        for marker in ("assign_reviewers_as_admin", "record_editorial_decision_as_admin",
                       "reviewer_total < 2", "conflict_free_confirmed is true",
                       "finalize_published_article_as_admin", "register_manuscript_version_as_author",
                       "manuscript_versions_one_current_idx", "ranked_versions"):
            if marker not in migration_content:
                failures.append(f"editorial migration: missing hardening rule: {marker}")
    else:
        failures.append("supabase/migrations: missing transactional editorial workflow migration")
    reviewer_script = ROOT / "assets/js/reviewer.js"
    if reviewer_script.is_file() and "conflict_free_confirmed" not in reviewer_script.read_text(encoding="utf-8"):
        failures.append("reviewer.js: review submission does not capture a conflict-of-interest confirmation")

    # Author declarations must be collected and kept outside reviewer-facing records.
    portal_file = ROOT / "portal/index.html"
    author_file = ROOT / "assets/js/author.js"
    admin_file = ROOT / "assets/js/admin.js"
    if portal_file.is_file():
        portal_content = portal_file.read_text(encoding="utf-8")
        for marker in ("manuscript-funding", "manuscript-conflicts", "manuscript-ethics",
                       "manuscript-data", "manuscript-ai", "manuscript-contributions"):
            if marker not in portal_content:
                failures.append(f"portal: missing required author declaration field: {marker}")
    if author_file.is_file():
        author_content = author_file.read_text(encoding="utf-8")
        if "p_declarations: declarations" not in author_content:
            failures.append("author.js: private author declarations are not sent through the submission RPC")
    if admin_file.is_file():
        admin_content = admin_file.read_text(encoding="utf-8")
        for marker in ("funding_statement", "competing_interests", "ethics_statement",
                       "data_availability", "ai_use_statement", "author_contributions"):
            if marker not in admin_content:
                failures.append(f"admin.js: admin disclosure viewer is missing {marker}")
        for marker in ("renderCurrentRoundReviews", "confidential_comments", "author_comments",
                       "Current-round reviewer reports", "Review round"):
            if marker not in admin_content:
                failures.append(f"admin.js: editorial decision view is missing current-round reviewer content: {marker}")
        if '.eq("role", "reviewer").eq("approval_status", "approved")' not in admin_content:
            failures.append("admin.js: reviewer assignment picker must list only approved reviewer accounts")
        if '.eq("is_current",true)' not in admin_content:
            failures.append("admin.js: publication picker must select the database-marked current manuscript version")
    if schema_file.is_file():
        schema_private = schema_file.read_text(encoding="utf-8")
        for marker in ("funding_statement text not null", "competing_interests text not null",
                       "ethics_statement text not null", "data_availability text not null",
                       "ai_use_statement text not null", "author_contributions text not null",
                       "p_declarations jsonb", "public.submit_manuscript(text,text,text[],text,text,text,jsonb)"):
            if marker not in schema_private:
                failures.append(f"supabase/schema.sql: missing private author declaration field or RPC: {marker}")
        reviewer_table = schema_private[schema_private.find("create table if not exists public.reviews"):schema_private.find("create table if not exists public.editorial_decisions")]
        if any(field in reviewer_table for field in ("funding_statement", "competing_interests", "ethics_statement", "data_availability", "ai_use_statement", "author_contributions")):
            failures.append("supabase/schema.sql: author declarations must not be stored in reviewer-facing review records")
    if migration.is_file():
        migration_declarations = migration.read_text(encoding="utf-8")
        for marker in ("drop function if exists public.submit_manuscript", "p_declarations jsonb",
                       "published_issues_public", "published_articles"):
            if marker not in migration_declarations:
                failures.append(f"editorial migration: missing author declaration migration step: {marker}")
    if schema_file.is_file():
        schema_for_workflow = schema_file.read_text(encoding="utf-8")
        if ("assign_reviewers_as_admin" not in schema_for_workflow or "reviewer_total < 2" not in schema_for_workflow
                or "manuscript_versions_one_current_idx" not in schema_for_workflow):
            failures.append("supabase/schema.sql: fresh-install schema does not contain the same two-reviewer enforcement")
        if 'not exists(select 1 from public.manuscript_versions v where v.storage_path=name)' not in schema_for_workflow:
            failures.append("supabase/schema.sql: authors must not be able to delete registered manuscript PDFs")
    if migration.is_file():
        migration_security = migration.read_text(encoding="utf-8")
        if 'drop policy if exists "manuscript_pdf_owner_delete" on storage.objects' not in migration_security:
            failures.append("editorial migration: existing storage delete policy must be replaced")
        if 'not exists(select 1 from public.manuscript_versions v where v.storage_path=name)' not in migration_security:
            failures.append("editorial migration: author file deletion must be limited to orphan uploads")

    # Public policy pages must be discoverable, complete and explicit about
    # independent status, indexing claims and unconfigured publisher services.
    policy_pages = (
        "journal-policies/index.html",
        "journal-policies/apc-and-fees/index.html",
        "journal-policies/archiving-and-preservation/index.html",
        "journal-policies/complaints-and-appeals/index.html",
        "journal-policies/conflicts-of-interest/index.html",
        "journal-policies/corrections-and-retractions/index.html",
        "journal-policies/plagiarism-and-research-integrity/index.html",
        "journal-policies/ai-use-and-disclosure/index.html",
        "journal-policies/research-data-and-reproducibility/index.html",
        "journal-policies/copyright-and-licensing/index.html",
        "journal-policies/indexing-and-metrics/index.html",
        "journal-policies/editorial-independence/index.html",
        "accessibility/index.html",
        "terms/index.html"
    )
    for relative in policy_pages:
        policy = ROOT / relative
        if not policy.is_file():
            failures.append(f"{relative}: required public policy page is missing")
    indexing_policy = ROOT / "journal-policies/indexing-and-metrics/index.html"
    if indexing_policy.is_file():
        indexing_content = indexing_policy.read_text(encoding="utf-8").lower()
        for marker in ("no indexing or ranking is claimed", "not an ieee publication", "citation manipulation"):
            if marker not in indexing_content:
                failures.append(f"indexing policy: missing transparency statement: {marker}")
    scope_page = ROOT / "aims-scope/index.html"
    if scope_page.is_file() and "not an IEEE publication" not in scope_page.read_text(encoding="utf-8"):
        failures.append("aims-scope: must clarify that IEEE topic overlap is not IEEE affiliation or endorsement")

    if not (ROOT / "404.html").is_file():
        failures.append("404.html: missing custom not-found page")

    # Both public-facing footers must use white backgrounds and dark readable text.
    journal_footer_css = (ROOT / "assets/css/style.css").read_text(encoding="utf-8")
    symposium_footer_css = (ROOT / "assets/css/symposium.css").read_text(encoding="utf-8")
    if ".site-footer{padding:38px 0 18px!important;background:#fff!important;" not in journal_footer_css:
        failures.append("Journal footer must use the structured white academic layout.")
    if ".s-footer{padding:34px 0 16px!important;background:#fff!important;" not in symposium_footer_css:
        failures.append("Symposium footer must use the structured white academic layout.")
    journal_script = (ROOT / "assets/js/site.js").read_text(encoding="utf-8")
    symposium_script = (ROOT / "assets/js/symposium.js").read_text(encoding="utf-8")
    for marker in ("footer-navigation", "Explore", "Publish with AEGIS", "Policies & support"):
        if marker not in journal_script:
            failures.append(f"Journal footer is missing navigation group: {marker}")
    for marker in ("s-footer-group", "Explore the symposium", "Participate", "People & information"):
        if marker not in symposium_script:
            failures.append(f"Symposium footer is missing navigation group: {marker}")
    if "border-image:none!important" not in journal_footer_css or "color:#20384E!important" not in journal_footer_css:
        failures.append("Journal footer must suppress legacy gradient borders and force dark navigation links.")
    if "grid-template-columns:minmax(0,1fr)!important" not in journal_footer_css:
        failures.append("Journal publisher identity details must use a single readable column.")
    if "border-image:none!important" not in symposium_footer_css or "color:#20384E!important" not in symposium_footer_css:
        failures.append("Symposium footer must use dark links and a clean non-gradient divider.")

    # Firebase project wiring, public web configuration and backend security foundation.
    firebase_project = json.loads((ROOT / ".firebaserc").read_text(encoding="utf-8"))
    firebase_settings = json.loads((ROOT / "firebase.json").read_text(encoding="utf-8"))
    firebase_indexes = json.loads((ROOT / "firestore.indexes.json").read_text(encoding="utf-8"))
    firebase_package = json.loads((ROOT / "functions/package.json").read_text(encoding="utf-8"))
    firebase_config = (ROOT / "assets/js/firebase/config.js").read_text(encoding="utf-8")
    firebase_auth = (ROOT / "assets/js/firebase/auth.js").read_text(encoding="utf-8")
    firebase_functions = (ROOT / "functions/src/index.ts").read_text(encoding="utf-8")
    firestore_rules = (ROOT / "firestore.rules").read_text(encoding="utf-8")
    storage_rules = (ROOT / "storage.rules").read_text(encoding="utf-8")
    if firebase_project.get("projects", {}).get("default") != "aegis-journal-77b8e":
        failures.append("Firebase CLI project alias must target aegis-journal-77b8e.")
    if 'projectId: "aegis-journal-77b8e"' not in firebase_config or "aegis-journal-77b8e.firebasestorage.app" not in firebase_config:
        failures.append("Firebase Web SDK configuration does not match the supplied AEGIS project.")
    if "AIzaSyA3jNQTJJYG1uPe3XoUQofuaNb5wqC7uI8" not in firebase_config or 'measurementId: "G-4BMWL0JJGD"' not in firebase_config:
        failures.append("Firebase Web SDK configuration is missing the supplied app identifiers.")
    if "private_key" in firebase_config.lower() or "service_account" in firebase_config.lower() or "service_role" in firebase_config.lower():
        failures.append("Firebase browser configuration must not contain server credentials.")
    if firebase_settings.get("firestore", {}).get("rules") != "firestore.rules":
        failures.append("firebase.json must deploy the repository Firestore Rules.")
    if firebase_settings.get("storage", {}).get("rules") != "storage.rules":
        failures.append("firebase.json must deploy the repository Storage Rules.")
    if firebase_settings.get("functions", [{}])[0].get("runtime") != "nodejs22":
        failures.append("Firebase Functions must use the supported Node.js 22 runtime.")
    if not firebase_indexes.get("indexes"):
        failures.append("Firestore composite indexes are missing.")
    if firebase_package.get("engines", {}).get("node") != "22":
        failures.append("Firebase Functions package must target Node.js 22.")
    for marker in ("bootstrapFirstAdmin", "adminCreateReviewer", "assignReviewers",
                   "submitReviewerReview", "recordEditorialDecision",
                   "sendEditorialApplicationAcknowledgement", "onDocumentCreated",
                   "Idempotency-Key", "AEGIS_BOOTSTRAP_ADMIN_EMAIL",
                   "AEGIS_RESEND_API_KEY", "AEGIS_RESEND_FROM",
                   "requireAdmin", "requireReviewer"):
        if marker not in firebase_functions:
            failures.append(f"Firebase editorial functions are missing security or workflow component: {marker}")
    if "match /{document=**}" not in firestore_rules or "allow read, write: if false" not in firestore_rules:
        failures.append("Firestore Rules must retain the final deny-by-default catch-all.")
    if firestore_rules.count("match /editorialApplications/{applicationId}") != 1:
        failures.append("Firestore Rules must contain exactly one editorialApplications match block.")
    if firestore_rules.rstrip().endswith(")"):
        failures.append("Firestore Rules must not contain a duplicated trailing application-rule fragment.")
    if not firestore_rules.rstrip().endswith("}"):
        failures.append("Firestore Rules must end with the closing service brace.")

    if "function userProfile(" in firestore_rules:
        failures.append("Firestore Rules contain an unused userProfile helper that should be removed.")
    editorial_application_page = (ROOT / "apply-for-editorial-board/index.html").read_text(encoding="utf-8")
    editorial_application_script = (ROOT / "assets/js/editorial-application.js").read_text(encoding="utf-8")
    for marker in ("APP_CHECK_RECAPTCHA_ENTERPRISE_SITE_KEY", "FIRESTORE_APP_CHECK_ENFORCED",
                   "initializeAppCheck", "ReCaptchaEnterpriseProvider"):
        if marker not in firebase_config:
            failures.append(f"Firebase App Check configuration is missing: {marker}")
    for marker in ('doc(collection(firestore, "editorialApplications"))',
                   "await setDoc(applicationReference, application)",
                   "serverTimestamp()", "recentPublications", "privacyAcknowledged",
                   "applicationStatus: \"received\"",
                   "acknowledgementDocumentStatus", "uploadBytes"):
        if marker not in editorial_application_script:
            failures.append(f"Editorial application script is missing Firebase submission component: {marker}")
    for marker in ("allow create: if validPublicEditorialApplication();",
                   "allow get, list: if isAdmin();",
                   "allow update, delete: if false;",
                   "request.auth == null", "data.submittedAt == request.time",
                   "data.mobileNumber is string", "data.acknowledgementEmail is string",
                   'data.acknowledgementEmailStatus == "queued"'):
        if marker not in firestore_rules:
            failures.append(f"Firestore Rules do not enforce editorial application boundary: {marker}")
    if "FIRESTORE_APP_CHECK_ENFORCED = true" not in firebase_config:
        failures.append("Public editorial application writes must remain gated unless Firestore App Check is enforced.")
    if 'type="module" src="/assets/js/editorial-application.js"' not in editorial_application_page:
        failures.append("Editorial application page must load its Firebase submission module.")
    if 'id="editorial-application-submit"' not in editorial_application_page:
        failures.append("Editorial application page is missing the Firebase submission button.")
    if "Prepare application email" in editorial_application_page or "mailto:service@siteracademynorge.no?subject=AEGIS%20Editorial%20Board%20Application" in editorial_application_script:
        failures.append("Editorial application submission must write to Firebase, not open an email draft.")


    if "allow delete: if false" not in storage_rules or "15 * 1024 * 1024" not in storage_rules:
        failures.append("Storage Rules must deny manuscript deletion and enforce the 15 MB PDF limit.")
    if "signInWithEmailAndPassword" not in firebase_auth or "sendEmailVerification" not in firebase_auth:
        failures.append("Firebase Auth helpers must support email/password sign-in and verification.")
    if "migration" not in (ROOT / "portal/index.html").read_text(encoding="utf-8").lower():
        failures.append("The portal must clearly indicate that the Firebase migration is not yet complete.")

    # Editorial recruitment page must be public, complete and must not name a current incumbent.
    editorial_application = ROOT / "apply-for-editorial-board/index.html"
    editorial_board_page = ROOT / "editorial-board/index.html"
    contact_page = ROOT / "contact/index.html"
    if not editorial_application.is_file():
        failures.append("apply-for-editorial-board/index.html: missing editorial recruitment application page")
    else:
        application_content = editorial_application.read_text(encoding="utf-8")
        for marker in ("Apply for Editorial Board", "Editor-in-Chief", "1 position",
                       "Associate Editors", "2 positions", "Editorial Board Members",
                       "4–5 positions", "Editorial Advisory Members", "Optional",
                       "Selection criteria", "Research expertise directly relevant to AEGIS",
                       "A verifiable academic or research background",
                       "Recent and meaningful research contributions",
                       "Experience with peer review or academic publishing",
                       "Willingness and availability to participate",
                       "app-full-name", "app-designation", "app-institution", "app-country",
                       "app-orcid", "app-google-scholar",
                       "app-publication-1", "app-publication-2", "app-publication-3",
                       "app-publication-4", "app-publication-5", "app-research-specialisation",
                       "app-editorial-experience", "app-board-memberships",
                       "app-institutional-email", "app-mobile-number", "app-acknowledgement-email",
                       "app-invitation-status", "app-invitation-response",
                       "app-confidentiality", "app-accuracy", "app-availability", "app-privacy",
                       "editorial-application.js", "service@siteracademynorge.no"):
            if marker not in application_content:
                failures.append(f"Editorial application page is missing required field, criterion or role information: {marker}")
        editorial_field_order = (
            "app-full-name", "app-designation", "app-institution", "app-country",
            "app-orcid", "app-google-scholar",
            "app-publication-1", "app-publication-2", "app-publication-3",
            "app-publication-4", "app-publication-5", "app-research-specialisation",
            "app-editorial-experience", "app-board-memberships",
            "app-institutional-email", "app-mobile-number", "app-acknowledgement-email",
            "app-invitation-status", "app-invitation-response"
        )
        field_positions = [application_content.find(f'id="{field_id}"') for field_id in editorial_field_order]
        if any(position < 0 for position in field_positions) or field_positions != sorted(field_positions):
            failures.append("Editorial application fields do not follow the requested order.")
        if "app-institutional-profile" in application_content:
            failures.append("The official institutional profile field must be removed from the application form.")
        if 'id="app-mobile-number"' not in application_content or 'type="tel"' not in application_content:
            failures.append("The editorial application form must collect a mobile number.")
        if 'id="app-acknowledgement-email"' not in application_content or 'name="Acknowledgement letter email"' not in application_content:
            failures.append("The editorial application form must collect a separate acknowledgement-letter email address.")

        if 'id="app-publication-1" name="Recent publication 1" required' not in application_content:
            failures.append("The first recent publication must be required.")
        if 'id="app-publication-3" name="Recent publication 3" required' not in application_content:
            failures.append("The third recent publication must be required.")
        if 'id="app-publication-4" name="Recent publication 4" required' in application_content or 'id="app-publication-5" name="Recent publication 5" required' in application_content:
            failures.append("The fourth and fifth recent publications must remain optional.")
        if "https://aegis.siteracademynorge.no/apply-for-editorial-board/" not in application_content:
            failures.append("Editorial application page is missing its canonical URL.")
        if 'type="module" src="/assets/js/editorial-application.js"' not in application_content:
            failures.append("Editorial application page must load the Firebase submission module.")
        if "Prepare application email" in application_content:
            failures.append("Editorial application page must not use the email-draft submission workflow.")
        for internal_detail in ("Cloud Firestore", "Firebase App Check", "EUR3", "Automatic email delivery will begin"):
            if internal_detail.lower() in application_content.lower():
                failures.append(f"Editorial application page exposes technical backend status: {internal_detail}")
        for user_facing_detail in ("Application privacy", "authorised AEGIS editorial administrators", "Privacy &amp; Data Protection notice"):
            if user_facing_detail.lower() not in application_content.lower():
                failures.append(f"Editorial application page is missing its applicant-facing privacy guidance: {user_facing_detail}")

    for public_page in (editorial_board_page, contact_page):
        if public_page.is_file() and "dr. saju mohanan" in public_page.read_text(encoding="utf-8").lower():
            failures.append(f"{public_page.relative_to(ROOT)}: former named Editor-in-Chief attribution must be removed.")
    all_public_html = " ".join(
        page.read_text(encoding="utf-8")
        for page in ROOT.rglob("*.html")
        if not any(part in GENERATED_DIRECTORIES for part in page.relative_to(ROOT).parts)
    )
    if "dr. saju mohanan" in all_public_html.lower():
        failures.append("A named current Editor-in-Chief attribution remains in public HTML.")
    if "https://aegis.siteracademynorge.no/apply-for-editorial-board/" not in (ROOT / "sitemap.xml").read_text(encoding="utf-8"):
        failures.append("Sitemap is missing the Apply for Editorial Board route.")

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
