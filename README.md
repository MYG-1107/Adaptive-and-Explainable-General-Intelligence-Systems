# AEGIS — Adaptive and Explainable General Intelligence Systems

Static academic journal website and editorial workflow for **AEGIS**, published by **SITER Academy, Norway**.

- Public site: https://aegis.siteracademynorge.no
- Frontend: HTML5, CSS3, ES modules, vanilla JavaScript
- Hosting: GitHub Pages
- Backend: Supabase PostgreSQL, Auth, Row-Level Security, private/public Storage, Edge Functions
- Email: Supabase Auth custom SMTP for verification and invitations; Resend API for editorial-decision notifications

The website is build-tool-free. GitHub Pages serves the files directly. Only the Supabase project URL and public anon key belong in browser code. Never expose a Supabase service_role key, Resend API key, SMTP password, or database password in this repository.

Public pages use clean directory URLs such as `/aims-scope/` and `/portal/`; legacy `.html` page URLs redirect to their clean routes. Published article landing pages should likewise be deployed as a directory containing `index.html`.

## Confirmed journal particulars

The publisher has confirmed the following information for the public journal website:

- Publisher: SITER Academy, Norway
- Publisher address: Langenesvegen 25, 5258 Blomsterdalen, Bergen, Norway
- Editorial contact: service@siteracademynorge.no
- Editorial leadership: initial recruitment is in progress
- Planned publication frequency: Quarterly
- ISSN: not yet assigned
- DOI registration: not yet established
- APC / submission-fee policy: under consideration; do not advertise a fee or claim that publication is free until the publisher approves and publishes the policy
- Editorial Board: recruitment and appointments are in progress
- Supabase: project not yet created; the portal is not operational until the database, Auth, Storage, SMTP, and Edge Functions are configured and tested

The public Contact page is available at `/contact/`. Editorial leadership and board appointments are being recruited; only verified and accepted appointments may be published with the individual's consent. Do not invent an ISSN, DOI prefix, fee waiver, publication history, index listing, or board appointment.

## 1. Repository layout

~~~text
.
├── CNAME
├── index.html
├── aims-scope/index.html
├── editorial-board/index.html
├── apply-for-editorial-board/index.html
├── guidelines/index.html
├── archives/index.html
├── publication-ethics/index.html
├── open-access/index.html
├── privacy/index.html
├── journal-policies/ (APC, archiving, complaints, COI, corrections, originality, AI, data, rights, metrics, governance)
├── accessibility/index.html
├── terms/index.html
├── contact/index.html
├── portal/index.html
├── assets/css/style.css
├── assets/js/{config,site,auth,portal,public-data,author,reviewer,admin}.js
├── templates/README.txt
├── volumes/v1i1/article-template.html
├── supabase/schema.sql
├── supabase/migrations/20261218_01_editorial_workflow_hardening.sql
├── supabase/config.toml
├── supabase/functions/{admin-create-reviewer,admin-manage,editorial-decision}/index.ts
├── sitemap.xml
└── robots.txt
~~~

## 2. Create and configure Supabase

1. Create a Supabase project and select a region appropriate for the journal's data-governance requirements.
2. In the Supabase SQL Editor, run the complete supabase/schema.sql file for a fresh project. It creates role and workflow enums, profile triggers, manuscript and review tables, transactional editorial RPCs, RLS policies, safe public/author views, and Storage buckets. For an existing project that already has the earlier schema, apply each file in `supabase/migrations/` in filename order; back up the database first and verify the migration result before deploying the matching frontend/Edge Function code.
3. In Project Settings → API, copy the Project URL and the anon / publishable key. Edit assets/js/config.js:

~~~js
export const SUPABASE_URL = "https://YOUR-REAL-PROJECT-REF.supabase.co";
export const SUPABASE_ANON_KEY = "YOUR_REAL_ANON_OR_PUBLISHABLE_KEY";
~~~

The anon key is designed for browser use only when RLS is enabled and correctly configured. Do not use the service_role key here.

4. In Authentication → URL Configuration, set the Site URL to https://aegis.siteracademynorge.no and add these Redirect URLs:
   - https://aegis.siteracademynorge.no/portal/
   - https://aegis.siteracademynorge.no/portal/?verified=1
   - https://aegis.siteracademynorge.no/portal/?mode=set-password
   - https://aegis.siteracademynorge.no/portal/?mode=reset-password
   - Your local development URL, for example http://localhost:5500/portal/

5. Enable email confirmations in Authentication → Providers → Email. Require strong passwords and consider enabling MFA for editorial administrators.
6. Configure a custom SMTP provider in Authentication → SMTP Settings. Use a verified sender/domain from Resend, Brevo, or another transactional email service. Set SMTP host, port, username, password, sender email, and sender name. Configure SPF, DKIM, and DMARC records with the provider. Test signup confirmation, password reset, and reviewer invitation emails before launch.
7. Configure Auth email templates, especially Confirm signup, Invite user, and Reset password, so the links return to the AEGIS portal. The reviewer invitation is a one-time secure link; reviewers set their own password rather than receiving a shared or plaintext password.

### Configure Edge Function secrets and deploy

Install the Supabase CLI, authenticate, and link this repository to the project:

~~~bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
~~~

Set server-side secrets (replace values locally; do not commit them):

~~~bash
supabase secrets set RESEND_API_KEY=re_xxxxxxxxx EMAIL_FROM="AEGIS Editorial Office <editorial@your-verified-domain>" APP_URL=https://aegis.siteracademynorge.no ALLOWED_ORIGIN=https://aegis.siteracademynorge.no
~~~

Supabase provides SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY to deployed Edge Functions. Never copy the service key into website JavaScript or GitHub Pages.

Deploy the privileged functions:

~~~bash
supabase functions deploy admin-create-reviewer
supabase functions deploy admin-manage
supabase functions deploy editorial-decision
~~~

The functions validate the caller's access token and confirm the caller has the admin profile role before using the service-role client. Their CORS origin is restricted to `ALLOWED_ORIGIN`; set that secret to the exact production origin (and a separate approved origin for a controlled preview environment if required). They are not intended to be called anonymously.

## 3. Create the first administrator

1. Register your own account through /portal/ as an author and verify the email.
2. In Supabase SQL Editor, replace the email below and run the bootstrap statements. Run this only from the trusted SQL console:

~~~sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'::jsonb
where id = (select id from auth.users where email = 'YOUR_ADMIN_EMAIL' limit 1);

update public.profiles
set role = 'admin', approval_status = 'approved'
where id = (select id from auth.users where email = 'YOUR_ADMIN_EMAIL' limit 1);
~~~

3. Sign out and sign in again so the session refreshes. Confirm the Admin Dashboard is shown.
4. Do not grant admin access through editable user metadata or a browser-side update. The role is stored in Supabase app metadata/profile and is not a self-service field.

## 4. Editorial workflow

### Editorial Board applicants

Public editorial-member interest is handled by direct email to `service@siteracademynorge.no` using the subject `AEGIS Journal | Editorial Board Interest`. The public Editorial Board page explains the academic profile information to include. The editorial office reviews expressions of interest manually; applications do not create an account or a portal queue. The Editorial Portal route remains in the repository for authorised workflow access but is intentionally omitted from public navigation.

The application contains two distinct choices: required consent for use of the submitted information to evaluate/respond to the application, and a separate optional consent for public display of selected profile details if appointed. An appointment alone is not permission to publish a person's profile. The Supabase approval function therefore defaults `public_profile` to false; a public listing must wait until the optional consent is recorded and verified by the editorial office.

This differs from the planned Supabase applicant approval flow represented in the database schema and admin Edge Function. That database-driven application flow is not connected to the current public form and should not be described as active unless a future implementation replaces the email route and is tested end to end.

### Authors

Authors register and verify email, then submit a title, abstract, keywords, co-author details, and an anonymised PDF (maximum 15 MB). A server-side RPC creates the manuscript and separates personally identifying author details from reviewer-facing manuscript content. The PDF is stored in the private manuscripts bucket. Authors can see their own submission states, released decision letters, and author-facing reviewer comments. New PDF versions are available for manuscripts marked Revisions Required.

### Reviewers

There is no public reviewer registration. An administrator creates an account from the Admin Dashboard. Supabase Auth sends a secure invitation using the configured SMTP provider. Reviewers can access only explicitly assigned manuscripts. Reviewer access to the PDF is mediated by Storage RLS and the frontend creates a five-minute signed URL. Reviews contain separate confidential editor comments and constructive author comments. Authors receive only the author-facing comments through a separate view after an editorial decision is recorded.

### Editors and publication

The author submission must include funding, conflict-of-interest, ethics/consent, data availability, AI-use and author-contribution declarations. The portal stores these in the private editorial record and does not expose them to reviewers during double-blind assessment.

The administrator must assign exactly two different approved reviewers for each research article. The assignment and manuscript status transition are performed by a database RPC in one transaction. A final decision is committed by a second transactional RPC only after both reviewers in the active round have submitted reports with an explicit conflict-free confirmation. The decision remains available in the portal if Resend delivery fails; the response reports that email was not confirmed and the function logs should be reviewed. Reviewer assignments are retained by review round for an audit trail. The database access helper grants manuscript and private-file access only to reviewers assigned in the latest round, so a reviewer replaced in a later round does not retain access to the current private manuscript files. Manuscript versions are normalised during migration and a partial unique index ensures that only one version per manuscript can be marked current; publication RPCs accept only that current version. Authors can remove an orphaned upload if its version registration fails, but cannot delete a PDF after it has been registered in the manuscript history. The review-insert policy independently requires the latest round and an `Under Review` manuscript state, preventing a stale reviewer from bypassing the interface and inserting a report directly.

Before publishing, create the relevant volume and issue in the Admin Dashboard. For an accepted paper, choose the final manuscript PDF, issue, display author names, pages, and the article landing-page path. The backend copies the PDF from private storage to the public published-papers bucket and records the publication.

**Important static-site publication step:** the Edge Function cannot write files into this GitHub repository. For each article, create a directory such as `volumes/v1i1/article-slug/` with an `index.html` copied from `volumes/v1i1/article-template.html`. Replace every placeholder (including all Google Scholar Highwire Press citation metadata and the public PDF URL), and commit that page through a pull request. Enter the directory URL ending in `/` in the editorial portal. Confirm the clean landing-page URL and PDF work before announcing the article. The publication record becomes visible in the archives once its issue and volume are marked published.

## 5. GitHub Pages and custom domain

1. Merge the website files into the repository's main branch.
2. In Repository → Settings → Pages, select GitHub Actions as the build and deployment source. The workflow at .github/workflows/pages.yml publishes the repository root on pushes to main only after the reusable validation workflow succeeds. The deployment workflow depends on the full .github/workflows/validate.yml checks, including the repository audit and desktop/mobile Playwright smoke tests.
3. The root CNAME file contains aegis.siteracademynorge.no. At the DNS provider for siteracademynorge.no, create a CNAME record:
   - Name / Host: aegis
   - Target: MYG-1107.github.io
4. Wait for DNS propagation, then verify the custom domain in GitHub Pages settings and enable Enforce HTTPS when the certificate is available.
5. Check the public home page, /robots.txt, and /sitemap.xml. Add the sitemap in Google Search Console after the domain is verified.

If the organisation's DNS is managed elsewhere, coordinate the record with its domain administrator. Do not create conflicting A/AAAA and CNAME records for the same hostname.

## 6. Local preview

Because the site uses ES modules, preview it through a local HTTP server rather than opening HTML files directly:

~~~bash
python -m http.server 5500
~~~

Open http://localhost:5500. Static pages render without Supabase, but the portal and database-driven sections require a configured Supabase project and the local URL must be allowed in Auth Redirect URLs.

## 7. Security and launch checklist

- [ ] Create the Supabase project, then replace the Supabase URL and anon key in assets/js/config.js.
- [ ] Run supabase/schema.sql for a fresh project, or apply all pending supabase/migrations/ files in filename order for an existing project; back up first.
- [ ] Verify the two-reviewer assignment RPC and decision RPC using two separate reviewer accounts; verify direct API calls cannot bypass the minimum.
- [ ] Verify each reviewer must explicitly declare that no disqualifying conflict exists before submitting a report.
- [ ] Deploy all three Edge Functions and set Resend / sender / app URL / ALLOWED_ORIGIN secrets.
- [ ] Configure and test custom SMTP for confirmation, invite, and password-reset messages.
- [ ] Bootstrap the first admin using the trusted SQL console.
- [ ] Test with separate author, reviewer, editorial applicant, editorial board, and admin accounts.
- [ ] Verify an author cannot read another author's private profile or manuscripts.
- [ ] Verify a reviewer cannot list unassigned manuscripts, read author identity details, or retrieve confidential notes from another review.
- [ ] Verify the public site cannot read private PDFs or draft manuscripts.
- [ ] Verify assigned reviewers cannot read `manuscript_private_details` or author declarations, and authorised administrators can review them.
- [ ] Test signed PDF URLs expire and the published bucket contains only approved final files.
- [ ] Confirm anonymisation of submitted PDFs and inspect metadata. Client-side file checks are not malware scanning; implement server-side PDF validation, quarantine and malware scanning before handling real submissions.
- [ ] Establish and test backups, recovery, retention, incident response, correction/retraction, complaints/appeals, and conflict-of-interest procedures.
- [ ] Confirm the final APC/waiver policy, long-term preservation arrangement, publication agreement, privacy/legal basis and data retention before submissions open.
- [ ] Review legal/privacy notices, data retention, data residency, accessibility, and journal governance with the publisher before accepting real submissions.

The database schema and repository checks are implementation safeguards, not a certification of compliance with every legal, IEEE, DOAJ or indexing requirement. AEGIS is an independent journal; it is not an IEEE publication or IEEE Xplore partner. Indexing and ranking are determined by the relevant services; AEGIS must not claim inclusion, a metric or a ranking until formally confirmed. Never manipulate citations or ask authors to add irrelevant references to improve metrics.

## 8. Maintenance notes

- Keep the public anon key in the frontend, and keep the service role key and Resend key exclusively in Edge Function secrets.
- Review Supabase Auth logs, Edge Function logs, Storage usage, and database backups regularly.
- Update the Supabase JS CDN version intentionally after testing.
- Keep issue/volume publication states accurate and create a dedicated static article landing page for each publication.
- Update sitemap.xml when article pages are added. Do not submit the template page with unresolved metadata placeholders to indexing services.


## 9. Submission and conference management content

The public site includes an information area based on the supplied Journal Management System functionality plan, system updates, and journal workflow. It keeps the AEGIS journal publishing workflow distinct from conference and event-specific workflows.

Public routes:
- `/submission-system/` — three-area platform overview and documented capability status.
- `/submission-process/` — author registration, paper IDs, submission, revision history, and camera-ready stages.
- `/peer-review/` — blind review, multiple reviewers, independent reports, and revisions.
- `/editorial-workflow/` — editor, Editor-in-Chief, and administrator responsibilities.
- `/conference-management/` — multi-event workflows, special issues, and event-specific publication configuration.
- `/institution-registration/` — institution onboarding information and enquiry route.
- `/calls-for-papers/` — journal, conference, and special-issue call information.
- `/publication-workflow/` — camera-ready documents, copyright, PDF/HTML outputs, and article URLs.
- `/notifications/` — planned author, reviewer, and general email templates and deadline reminders.
- `/system-capabilities/` — requirements-plan status and items requiring verification.

The conference workflow source specifies Word-document submissions and camera-ready files. The existing AEGIS journal portal instead accepts an anonymised PDF (maximum 15 MB). These two submission paths are explicitly distinguished on the public pages; the new conference pages are explanatory content and do not imply that conference database tables or event-specific submission screens are deployed.

The Contact page includes the requested author inquiry fields (Author / Paper ID, Author name, Question). Since no Supabase project/contact endpoint has been connected, the form prepares an email in the visitor's email application. It does not save the enquiry to a database or claim that an email has been delivered.

Implementation status labels on the pages are transcribed carefully from the supplied planning documents. Where those documents conflict (for example, institution registration, analytics, and reviewer resume download), the pages call out the need to verify the deployed feature rather than presenting it as confirmed production functionality.


## 10. Editorial Board application email form

AEGIS editorial-member expressions of interest are received directly at `service@siteracademynorge.no` from the public Editorial Board page. The portal's author, reviewer and administrator application/authentication components remain in the repository; the portal is no longer linked from public navigation and remains `noindex,nofollow`. Author account registration and sign-in continue to use Supabase Auth when the project is configured.

**One-time activation required:** FormSubmit sends an activation request to the recipient mailbox when the form is first used. The mailbox owner must open that email and confirm the form before normal submissions are forwarded. After activation, test the form from the live website. Keep FormSubmit's CAPTCHA enabled. The form includes a honeypot field and redirects to `/editorial-application-received/`.

The application collects name, academic title, role requested, institution, department, country, institutional email, optional phone, ORCID, academic profile links, research specialisation, experience and short biography, plus an accuracy/processing consent. It does not request passwords or CV attachments.

FormSubmit is a third-party service. Its official help page and documentation state that it retains submission data for 30 days. Disclose the external processing in the application text and review the provider's current help information before using the service. Do not collect sensitive personal data through this form. See [FormSubmit help](https://formsubmit.co/help) and [FormSubmit documentation](https://formsubmit.co/documentation).

## 11. International Mega Symposium 2027 microsite

A separate event microsite is available under `/first-symposium-2027/`. Its public title is **International Mega Symposium 2027**, an AEGIS-aligned international research forum on adaptive, explainable and trustworthy intelligent systems. The proposed two-day dates are **27–28 January 2027** and the planned format is virtual.

Microsite routes:
- `/first-symposium-2027/` — event overview and landing page.
- `/first-symposium-2027/programme/` — proposed two-day programme with three special keynote sessions and a one-hour panel discussion (one moderator and three panellists).
- `/first-symposium-2027/call-for-papers/` — draft call and proposed paper requirements.
- `/first-symposium-2027/important-dates/` — proposed submission/review/presentation schedule.
- `/first-symposium-2027/tracks/` — proposed research themes.
- `/first-symposium-2027/submission/` — email-based author instructions, anonymisation and required declarations.
- `/first-symposium-2027/review/` — double-blind peer review.
- `/first-symposium-2027/presentation/` — invitation-to-present and online presentation plan.
- `/first-symposium-2027/publication/` — selected proceedings and no-publication-charge policy.
- `/first-symposium-2027/committee/` — proposed committee roles, pending confirmations.
- `/first-symposium-2027/institutions/` — proposed institutional outreach list, not confirmed partners.
- `/first-symposium-2027/contact/` — event enquiries.

The five institutions listed are outreach candidates only. Do not use their logos or describe them as co-hosts, sponsors, endorsed partners or committee institutions without written confirmation. The event title is International Mega Symposium 2027. The proposed dates are 27–28 January 2027; detailed timings, speakers, panel membership, tracks, institutional participation and schedule remain subject to organiser approval.

The symposium currently receives paper submissions by email at `service@siteracademynorge.no`, using the anonymised manuscript and separate author-details file described on the Submission page. The email route is a manual intake process: the organising office must acknowledge receipt, maintain the paper correspondence thread, verify required declarations, and assign a paper reference before review. This symposium email route is separate from the AEGIS journal's planned portal, which accepts anonymised PDF files when its Supabase backend is configured and tested. Do not represent email intake as an automated submission-management system.

**Publication promise:** no publication charge will be applied to selected papers published on the symposium website. Publication is selective and follows acceptance, presentation, final revisions, originality/format checks and editorial approval. Participation or registration fees have not been confirmed. The symposium proceedings must not be represented as an AEGIS journal issue or as DOI/ISBN/indexed proceedings unless those arrangements are formally established. The microsite retrieves contextual images from the Wikimedia Commons API and displays image-source, creator and licence information where supplied by the API.

**Recommended deployment path:** the microsite is a distinct sub-site at `https://aegis.siteracademynorge.no/first-symposium-2027/` in this repository. It can later be moved to a dedicated repository and custom subdomain after the event identity and domain are confirmed.
