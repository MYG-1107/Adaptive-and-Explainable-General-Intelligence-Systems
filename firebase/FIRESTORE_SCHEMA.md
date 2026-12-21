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

The public Apply for Editorial Board page writes a single validated document to `editorialApplications` using the Firebase Web SDK. The document contains the ordered applicant fields, the three-to-five publication list, consent confirmations, privacy-notice version, `applicationStatus: received`, source marker and a server timestamp. Firestore Rules allow create only for unauthenticated requests with the exact schema, expected field types and size limits. Only administrators can read the collection; public clients cannot read, update or delete application records.

**App Check must be enforced for Cloud Firestore before the public create rule is deployed and the form is enabled.** The web app uses the reCAPTCHA Enterprise App Check provider (Google Cloud Fraud Defense); its public Web site key is configured in `assets/js/firebase/config.js` and registered in Firebase App Check. The application page is enabled only while the site key is present in code and the Firestore App Check enforcement flag is set to true. The project owner has confirmed that Firestore App Check is enforced. App Check reduces abuse but is not a complete spam-prevention guarantee.

Applications are visible to project administrators in Firebase Console → Firestore Database → `editorialApplications`. Do not use real applicant details for test submissions; use the Firebase Emulator Suite for development tests. The current web dashboard does not yet include an editorial-application review screen, and no automatic email acknowledgement is sent.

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
