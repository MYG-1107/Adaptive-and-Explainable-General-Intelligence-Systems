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
- Publication frequency: two issues per year, scheduled for June and December
- ISSN: not yet assigned
- DOI registration: not yet established
- APC / submission-fee policy: Diamond Open Access for Volumes 1 and 2; no submission, editorial, peer-review, page, colour or APC charges for manuscripts submitted to either volume; publishing, hosting and editorial costs are supported by SITER Academy
- Editorial Board: recruitment and appointments are in progress
- Firebase project: `aegis-journal-77b8e` created; the default Firestore database exists in `eur3`. Firestore rules and indexes have been deployed. The public Editorial Board form is configured to collect applicant details, a written response and a completed acknowledgement `.docx` upload. Its file-upload flow requires a private Cloud Storage bucket, Blaze billing and separate Storage App Check enforcement; it remains disabled until those are configured. The acknowledgement email trigger is prepared but also waits for Blaze and Resend configuration. The author/reviewer/admin portal remains in migration.

The public Contact page is available at `/contact/`. Editorial leadership and board appointments are being recruited; only verified and accepted appointments may be published with the individual's consent. Do not invent an ISSN, DOI prefix, fee waiver, publication history, index listing, or board appointment.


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



## Security and secret management

See [SECURITY.md](SECURITY.md) for the distinction between public browser configuration and server-side secrets, provider-specific secret stores, App Check requirements, secret-scanning controls, and incident response guidance.
