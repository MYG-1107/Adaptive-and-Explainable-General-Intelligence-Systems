# AEGIS — Adaptive and Explainable General Intelligence Systems

Static academic journal website and editorial workflow for **AEGIS**, published by **SITER Academy, Norway**.

- Public site: https://aegis.siteracademynorge.no
- Frontend: HTML5, CSS3, ES modules, vanilla JavaScript
- Hosting: GitHub Pages
- Backend target: Firebase Authentication, Cloud Firestore, Firestore Security Rules, Cloud Storage and Cloud Functions
- Email: Firebase Auth verification/password recovery and Resend notifications from trusted server functions

The website is build-tool-free. GitHub Pages serves the public files directly. Firebase web configuration belongs in browser code; Firebase Admin credentials, Resend API keys and other server secrets must remain in Firebase Functions secrets and must never be committed.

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
- Firebase project: `aegis-journal-77b8e` created; the default Firestore database exists in `eur3`. Firestore rules and indexes have been deployed. The public Editorial Board form stores applications in Firestore; ordinary applications do not require Cloud Storage. Only candidates who have formally accepted an appointment need to submit the signed acknowledgement document. Its DOCX/PDF upload remains unavailable until a private Storage bucket, Blaze billing and separate Storage App Check enforcement are configured. The acknowledgement email trigger is prepared but also waits for Blaze and Resend configuration. The author/reviewer/admin portal remains in migration.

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
├── firebase.json
├── .firebaserc
├── firestore.rules
├── firestore.indexes.json
├── storage.rules
├── firebase/FIRESTORE_SCHEMA.md
├── functions/src/index.ts
├── assets/js/firebase/{config,auth}.js
├── supabase/schema.sql
├── supabase/migrations/20261218_01_editorial_workflow_hardening.sql
├── supabase/config.toml
├── supabase/functions/{admin-create-reviewer,admin-manage,editorial-decision}/index.ts
├── sitemap.xml
└── robots.txt
~~~

## 2. Firebase project configuration

The current backend target is Firebase project `aegis-journal-77b8e`. The default Cloud Firestore database has been created in Firebase Console. No manual collections are required: Firestore creates each collection when the first secured document is written.

### Firebase Console checklist

1. In **Project settings → General → Your apps**, confirm the registered web application is named **AEGIS Journal** and its project ID is `aegis-journal-77b8e`.
2. In **Security → Authentication → Sign-in method**, enable **Email/Password**.
3. In **Authentication → Settings → Authorized domains**, add `aegis.siteracademynorge.no`.
4. In **Firestore Database → Settings**, record the selected database location. The Cloud Functions source currently targets `europe-west1`; confirm the chosen function region is suitable for the Firestore location and journal data-residency requirements before deployment.
5. Keep the database in production mode. The repository's `firestore.rules` denies unlisted access by default.

The public Firebase Web SDK configuration supplied for this project is stored in `assets/js/firebase/config.js`. Firebase web API keys identify the project and are not administrator credentials. In Google Cloud Console → APIs & Services → Credentials, restrict the key to the AEGIS production domain (and any explicitly approved preview origin) and only the Firebase APIs used by the app. Protect backend data with Security Rules and App Check. Never put a service-account JSON, Admin SDK private key, or Resend secret in browser code.

### Install the Firebase CLI and deploy Firestore rules

Use Node.js 22 or later and the Firebase CLI:

~~~bash
npm install --global firebase-tools@15.40.0
firebase login
firebase use aegis-journal-77b8e
firebase deploy --only firestore:rules,firestore:indexes
~~~

The rules and indexes may be deployed while the project is on Spark. They do not activate Cloud Storage or Cloud Functions.

### Cloud Functions secrets

Before deploying server functions, configure the one-time bootstrap administrator email and a verified Resend sender:

~~~bash
firebase functions:secrets:set AEGIS_BOOTSTRAP_ADMIN_EMAIL
firebase functions:secrets:set AEGIS_RESEND_API_KEY
firebase functions:secrets:set AEGIS_RESEND_FROM
~~~

Use the administrator's exact email in the first secret. Use a Resend API key in the second, and a verified sender identity such as `AEGIS Editorial Office <service@siteracademynorge.no>` in the third. Do not put any of these values in GitHub.

### Billing gate for Storage and Cloud Functions

The project is currently on Firebase Spark. Cloud Storage for Firebase and Cloud Functions require the Blaze pay-as-you-go plan. Storage buckets are not available on Spark, and Cloud Functions cannot be deployed on Spark. Review the billing account, configure budget alerts and spend caps, and obtain the account owner's approval before upgrading. Budget alerts alone do not cap charges.

After the project owner approves Blaze and a default Storage bucket is provisioned:

~~~bash
firebase deploy --only storage
firebase deploy --only functions
~~~

The default bucket name configured by Firebase is `aegis-journal-77b8e.firebasestorage.app`. Do not assume Storage is available before the project is upgraded and the bucket is provisioned.

### Local development

Use the Firebase Local Emulator Suite before connecting production data:

~~~bash
firebase emulators:start --only auth,firestore,functions
~~~

The Cloud Storage emulator can be included after Storage is enabled and its rules are ready. Do not use production data or real author manuscripts for emulator tests.

## 3. First administrator and access controls

1. Enable Email/Password sign-in and add the journal domain to Authorized domains.
2. Register the designated first administrator through Firebase Authentication and verify that mailbox.
3. Ensure the corresponding `users/{uid}` profile has been created by the Firebase author-registration flow.
4. Set `AEGIS_BOOTSTRAP_ADMIN_EMAIL` to that exact verified address as a Cloud Functions secret.
5. After Blaze has been approved and the functions have been deployed, call `bootstrapFirstAdmin` once while signed in as that verified account.
6. Sign out and sign in again so Firebase refreshes the administrator custom claim. The bootstrap lock at `system/bootstrap` prevents a second initial administrator from being created through this route.

Reviewer accounts, reviewer assignments, reviewer reports and final editorial decisions are handled by trusted Cloud Functions. Browser clients cannot change account roles or write review assignments, confidential review reports, editorial decisions, published article records or bootstrap state directly.

### Migration status — do not enable the portal yet

The Firebase project and security foundation are being prepared, but the existing author, reviewer and admin dashboard modules still import the legacy Supabase client. They have not yet been migrated to the Firebase data model. The existing `supabase/` directory is retained as a legacy implementation reference; do not apply its SQL schema or deploy its Edge Functions for the new Firebase project.

Do not announce the editorial portal as active or accept production manuscripts until the Firebase client migration, Storage deployment, Cloud Functions deployment, role bootstrap, email delivery, rules tests, backup plan and end-to-end author/reviewer/admin tests are complete.

## 4. Editorial workflow

### Editorial Board applicants

Public editorial-member interest is handled by direct email to `service@siteracademynorge.no` using the subject `AEGIS Journal | Editorial Board Interest`. The public Editorial Board page explains the academic profile information to include. The editorial office reviews expressions of interest manually; applications do not create an account or a portal queue. The Editorial Portal route remains in the repository for authorised workflow access but is intentionally omitted from public navigation.

The application contains two distinct choices: required consent for use of the submitted information to evaluate/respond to the application, and a separate optional consent for public display of selected profile details if appointed. An appointment alone is not permission to publish a person's profile. The legacy Supabase approval function therefore defaults `public_profile` to false; a public listing must wait until the optional consent is recorded and verified by the editorial office.

This differs from the legacy Supabase applicant approval flow represented in the retained reference schema and Edge Function. That database-driven application flow is not connected to the current public form and should not be described as active unless a future implementation replaces the email route and is tested end to end.

### Authors

Authors register and verify email, then submit a title, abstract, keywords, co-author details, and an anonymised PDF (maximum 15 MB). A server-side RPC creates the manuscript and separates personally identifying author details from reviewer-facing manuscript content. The PDF is stored in the private manuscripts bucket. Authors can see their own submission states, released decision letters, and author-facing reviewer comments. New PDF versions are available for manuscripts marked Revisions Required.

### Reviewers

There is no public reviewer registration. An administrator creates an account from the Admin Dashboard. Firebase Authentication invitations are sent by the trusted reviewer-invitation Cloud Function using the configured Resend service. Reviewers can access only explicitly assigned manuscripts. Reviewer access to the PDF is mediated by Storage RLS and the frontend creates a five-minute signed URL. Reviews contain separate confidential editor comments and constructive author comments. Authors receive only the author-facing comments through a separate view after an editorial decision is recorded.

### Editors and publication

The author submission must include funding, conflict-of-interest, ethics/consent, data availability, AI-use and author-contribution declarations. The portal stores these in the private editorial record and does not expose them to reviewers during double-blind assessment.

The administrator must assign exactly two different approved reviewers for each research article. The assignment and manuscript status transition are performed by a database RPC in one transaction. A final decision is committed by a second transactional RPC only after both reviewers in the active round have submitted reports with an explicit conflict-free confirmation. The decision remains available in the portal if Resend delivery fails; the response reports that email was not confirmed and the function logs should be reviewed. Reviewer assignments are retained by review round for an audit trail. The database access helper grants manuscript and private-file access only to reviewers assigned in the latest round, so a reviewer replaced in a later round does not retain access to the current private manuscript files. Manuscript versions are normalised during migration and a partial unique index ensures that only one version per manuscript can be marked current; publication RPCs accept only that current version. Authors can remove an orphaned upload if its version registration fails, but cannot delete a PDF after it has been registered in the manuscript history. The review-insert policy independently requires the latest round and an `Under Review` manuscript state, preventing a stale reviewer from bypassing the interface and inserting a report directly.

Before publishing, create the relevant volume and issue in the Admin Dashboard. For an accepted paper, choose the final manuscript PDF, issue, display author names, pages, and the article landing-page path. The Firebase publication workflow will copy the approved PDF from private Storage to the public published bucket and record the publication after the Storage and Cloud Functions migration is deployed.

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

Open http://localhost:5500. Public static pages render independently of Firebase. The current portal is intentionally unavailable while its Supabase-dependent dashboard modules are being migrated to Firebase. Add the local development domain to Firebase Authentication Authorized domains before testing Firebase Auth.

## 7. Security and launch checklist

- [x] Create the Firebase project and provision its default Firestore database.
- [x] Add the Firebase Web SDK configuration, Firestore Rules, Storage Rules and initial Cloud Functions source to the repository.
- [x] Enable Firebase Email/Password Authentication and add the production domain to Authorized domains.
- [x] Confirm the Firestore database location (`eur3`) and deploy Firestore rules/indexes.
- [ ] Obtain billing-owner approval before upgrading to Blaze and provisioning Cloud Storage / deploying Cloud Functions.
- [ ] Register reCAPTCHA Enterprise (Google Cloud Fraud Defense) with Firebase App Check and enforce it for Firestore before enabling public application intake; enable appointment-document uploads only after the private Storage bucket and Cloud Storage App Check enforcement are configured.
- [ ] Migrate the author, reviewer and admin portal modules to Firebase, then complete end-to-end security tests before launch.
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
- Review Firebase Authentication logs, Cloud Functions logs, Firestore usage, Storage usage, and database backups regularly.
- Update the Firebase Web SDK version intentionally after testing.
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

The Contact page includes the requested author inquiry fields (Author / Paper ID, Author name, Question). Since no Firebase contact endpoint has been deployed, the form prepares an email in the visitor's email application. It does not save the enquiry to a database or claim that an email has been delivered.

Implementation status labels on the pages are transcribed carefully from the supplied planning documents. Where those documents conflict (for example, institution registration, analytics, and reviewer resume download), the pages call out the need to verify the deployed feature rather than presenting it as confirmed production functionality.


## 10. Editorial Board application form

The public `/apply-for-editorial-board/` form stores validated application records in the Firebase `editorialApplications` collection. Applicants provide their academic and contact details, publications, experience, invitation status and required declarations. Ordinary applications are submitted directly to Firestore and do not require Cloud Storage.

The form links to the AEGIS Editorial Board Member acknowledgement DOCX. This signed appointment-acceptance declaration is required only when a candidate selects **Formal invitation received — accepted**; self-initiated applicants and candidates awaiting a response are not asked to sign it. When online uploads are activated, the form accepts DOCX or PDF files up to 10 MB and stores them privately for authorised editorial administrators. The public website does not create a public file link. Until then, candidates who have formally accepted an appointment are directed to contact the editorial office to arrange secure receipt.

**Activation requirements:** Firestore application intake requires Firebase App Check with Firestore enforcement and can operate on Spark. Cloud Storage requires Blaze billing, an approved private bucket and separate Cloud Storage App Check enforcement. Keep `FIREBASE_STORAGE_APP_CHECK_ENFORCED = false` in `assets/js/firebase/config.js` until Storage enforcement is active; then deploy the Storage rules with `firebase deploy --only storage`. Ordinary applications remain independent of Storage.

The separate acknowledgement email trigger remains prepared but is not deployed. Until Blaze is approved, the Resend secrets are configured and `sendEditorialApplicationAcknowledgement` is deployed, no automatic acknowledgement email is sent. The on-screen message confirms receipt of the application only; it does not indicate appointment or selection.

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

The symposium currently receives paper submissions by email at `service@siteracademynorge.no`, using the anonymised manuscript and separate author-details file described on the Submission page. The email route is a manual intake process: the organising office must acknowledge receipt, maintain the paper correspondence thread, verify required declarations, and assign a paper reference before review. This symposium email route is separate from the AEGIS journal's planned portal, which will accept anonymised PDF files after the Firebase Storage and Cloud Functions backend is deployed and tested. Do not represent email intake as an automated submission-management system.

**Publication promise:** no publication charge will be applied to selected papers published on the symposium website. Publication is selective and follows acceptance, presentation, final revisions, originality/format checks and editorial approval. Participation or registration fees have not been confirmed. The symposium proceedings must not be represented as an AEGIS journal issue or as DOI/ISBN/indexed proceedings unless those arrangements are formally established. The microsite retrieves contextual images from the Wikimedia Commons API and displays image-source, creator and licence information where supplied by the API.

**Recommended deployment path:** the microsite is a distinct sub-site at `https://aegis.siteracademynorge.no/first-symposium-2027/` in this repository. It can later be moved to a dedicated repository and custom subdomain after the event identity and domain are confirmed.
