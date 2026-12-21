# AEGIS Firestore data model

The default Firestore database in project `aegis-journal-77b8e` has been created. Firestore creates collections automatically on the first successful document write, so do not manually create empty collections in the Console.

## Collections

| Collection / path | Purpose | Who can access |
|---|---|---|
| `users/{uid}` | User profile, affiliation, role and approval status | User can read/update approved profile fields; admins can review |
| `editorialApplications/{id}` | Public editorial applications with academic details, selected publications, invitation status and consent declarations | Public create only after App Check; admin read only; no client update/delete |
| `manuscripts/{id}` | Manuscript title, abstract, keywords, author ID, status and review round | Author owner, assigned reviewer for active round, admin |
| `manuscripts/{id}/authorPrivate/{id}` | Co-authors, author identity and declarations kept out of blind review | Author owner and admin only |
| `manuscripts/{id}/versions/{id}` | Version number, private Storage path, upload state and timestamps | Owner, active reviewers and admin |
| `manuscripts/{id}/currentReviewers/{uid}` | Current-round reviewer access marker | Reviewer sees own marker; admin sees all |
| `reviewerAssignments/{id}` | Immutable reviewer assignment history by review round | Assigned reviewer and admin |
| `reviews/{id}` | Recommendations, scores, confidential editor comments and author comments | Reviewer author of report and admin; not author-readable |
| `authorFeedback/{id}` | Released decision and author-facing review comments | Corresponding author and admin |
| `editorialDecisions/{id}` | Final decision and internal notes | Admin only |
| `volumes/{id}`, `issues/{id}` | Journal volume and issue metadata | Public when published; admin otherwise |
| `publishedArticles/{id}` | Public article metadata and landing-page/PDF references | Public when publicationStatus is `published`; admin otherwise |
| `system/bootstrap` | One-time first-administrator bootstrap lock | Admin only |

## Public editorial applications

The public Apply for Editorial Board page writes a single validated document to `editorialApplications` using the Firebase Web SDK. The document contains the ordered applicant fields, mobile number, separate acknowledgement-letter email address, the three-to-five publication list, consent confirmations, privacy-notice version, `applicationStatus: received`, `acknowledgementEmailStatus: queued`, source marker and a server timestamp. The removed official institutional profile URL is not collected. Four additional fields describe an optional formal appointment document: `acknowledgementDocumentPath`, `acknowledgementDocumentContentType`, `acknowledgementDocumentSizeBytes` and `acknowledgementDocumentStatus`. These are `not_required` with empty path/type and zero bytes for ordinary applicants; they are `uploaded` only when a candidate has accepted a formal appointment and the signed DOCX/PDF has been uploaded. Firestore Rules validate the exact schema, file path, MIME type, size and invitation-status relationship. Only administrators can read the collection; public clients cannot read, update or delete application records.

**App Check must be enforced for Cloud Firestore before the public create rule is deployed and the form is enabled.** The web app uses the reCAPTCHA Enterprise App Check provider (Google Cloud Fraud Defense); its public Web site key is configured in `assets/js/firebase/config.js` and registered in Firebase App Check. The application page is enabled only while the site key is present in code and the Firestore App Check enforcement flag is set to true. The project owner has confirmed that Firestore App Check is enforced. App Check reduces abuse but is not a complete spam-prevention guarantee.

Applications are visible to project administrators in Firebase Console → Firestore Database → `editorialApplications`. Do not use real applicant details for test submissions; use the Firebase Emulator Suite for development tests. A Firestore `onDocumentCreated` function named `sendEditorialApplicationAcknowledgement` sends a formal receipt letter to the separately supplied acknowledgement email using Resend. It marks the record as `sent` after confirmed delivery and uses a Resend idempotency key for safe retries. The function source is prepared but cannot be deployed while the project remains on Spark; until it is deployed on Blaze with the Resend secrets configured, records remain queued and no automatic letter is delivered. The current web dashboard does not yet include an editorial-application review screen.

## Acknowledgement letter delivery

Each submitted record stores `mobileNumber`, `acknowledgementEmail` and `acknowledgementEmailStatus: queued`. The mobile number is for editorial-office contact only; no SMS is sent. The separate acknowledgement email may match the official institutional email or be another address supplied by the applicant.

The trusted Cloud Function `sendEditorialApplicationAcknowledgement` listens for new application documents and sends a formal receipt letter through Resend. It confirms receipt only and explicitly states that it is not an appointment or selection decision. After a successful provider response, the function updates the document to `acknowledgementEmailStatus: sent` and records a server timestamp. The function uses a stable Resend idempotency key to avoid duplicate letters during retries.

This trigger requires Firebase Blaze, a verified Resend sender, and the `AEGIS_RESEND_API_KEY` and `AEGIS_RESEND_FROM` Functions secrets. Until the trigger has been deployed, new application documents stay queued and applicants receive only the on-screen reference confirmation.

## Role model

- `author`: created through public email/password registration.
- `reviewer`: created by an administrator through a trusted callable function and invited by email.
- `editorial_applicant`: reserved for a future structured application workflow.
- `editorial_board`: manually approved by an administrator after appointment.
- `admin`: assigned only by the one-time bootstrap function or trusted administrator operations.

The role field is never accepted from a browser update. Reviewers and administrators receive Firebase Auth custom claims through trusted Cloud Functions. Security Rules also check ownership and assignment state.

## Manuscript privacy

Author identity and declarations are stored separately from reviewer-facing manuscript metadata. Reviewers can read only a manuscript assigned to them in its current review round. Previous reviewer assignments remain in the audit trail but do not grant access to a newer round. Confidential reviewer comments are stored in `reviews`; released author-facing content is copied to `authorFeedback` by a trusted function after the editorial decision.

## Storage paths

- Private manuscript PDFs: `manuscripts/{authorUid}/{manuscriptId}/{versionId}.pdf`
- Public, accepted/published PDFs: `published/{volumeSlug}/{articleSlug}.pdf`

Cloud Storage is not available to this project while it remains on Firebase Spark. The Storage Rules are prepared but will not become usable until the project is upgraded to Blaze and the default bucket is provisioned.

## Security rule policy

All unlisted paths are denied. Browser clients cannot write reviewer assignments, review reports, decisions, published article records, role changes or bootstrap state. Those operations are reserved for trusted Cloud Functions using the Admin SDK.


## Editorial Board appointment acknowledgement document

The public form links to the existing DOCX acknowledgement declaration. This is an appointment-acceptance form, not a general application form, so the download/upload field is shown only when the candidate selects `Formal invitation received — accepted`. The completed document must be signed and dated and may be uploaded as DOCX or PDF up to 10 MB. It is stored privately at `editorialApplications/{uploadId}/acknowledgement.docx|pdf`; Storage rules allow reads only to administrators, reject overwrites and deletions, and validate document purpose, MIME type and size.

Cloud Storage is not active on the current Spark plan. The browser upload remains disabled until the project is upgraded to Blaze, the Storage bucket is provisioned, Cloud Storage App Check enforcement is enabled in Firebase Console, and `FIREBASE_STORAGE_APP_CHECK_ENFORCED` is set to `true` in the web configuration. Ordinary Firestore-only applications continue to work on Spark. While the upload is unavailable, a candidate who has accepted a formal appointment must contact the editorial office to arrange document delivery.
