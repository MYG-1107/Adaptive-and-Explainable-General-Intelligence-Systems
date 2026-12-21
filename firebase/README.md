# Firebase setup notes for AEGIS

Firebase project: `aegis-journal-77b8e`

The Firebase console screenshot confirms that the default Cloud Firestore database exists and is empty. This is expected. Collections appear automatically after the first successful document write; do not seed dummy records or weaken rules by using test mode.

## Console work still required

1. Enable **Authentication → Sign-in method → Email/Password**.
2. Add `aegis.siteracademynorge.no` under **Authentication → Settings → Authorized domains**.
3. In **Firestore Database → Settings**, note the database location. The current Functions/client configuration uses `europe-west1`; before deploying, ensure it is an appropriate region for the selected database location and the journal's data-residency requirements.
4. Keep Firestore in production mode.
5. Register the web application with Firebase App Check using **reCAPTCHA Enterprise / Google Cloud Fraud Defense**. Create a Web-type site key in Google Cloud Fraud Defense for `aegis.siteracademynorge.no`, then enter that site key in the Firebase App Check app registration. The public site key is placed in `assets/js/firebase/config.js`; do not put any Google Cloud service-account key or credential in browser code. Monitor App Check metrics and enable enforcement for Cloud Firestore before allowing the public application form to submit.

The configuration in `assets/js/firebase/config.js` is the public Web SDK configuration supplied for this project. It contains no Admin SDK credentials. Firebase documents that Firebase API keys are project/app identifiers, not secrets; API restrictions, Security Rules and App Check remain essential.

## Activate the public editorial application form

The `/apply-for-editorial-board/` page stores validated application details in the `editorialApplications` Firestore collection and uploads the applicant's completed AEGIS acknowledgement form to a private Cloud Storage path. The full application flow requires both Firestore and Cloud Storage. Firestore-only writes can work on Spark, but Cloud Storage access requires the Blaze plan, so the file-upload form remains disabled until Storage is available and Storage App Check enforcement is enabled.

Do not deploy the public-create Firestore rule or enable the form until App Check is ready:

1. In Google Cloud Console → **Security → Fraud Defense** (formerly reCAPTCHA Enterprise), make sure the project picker is set to `aegis-journal-77b8e`. Enable the reCAPTCHA Enterprise API if prompted. Create a **Web** score-based key for `aegis.siteracademynorge.no`. Do not add `localhost` to a production key, and leave **Use checkbox challenge** unselected.
2. In Firebase Console → **Security → App Check**, register the AEGIS web app with **Fraud Defense / reCAPTCHA Enterprise** and paste the Web site key from step 1 into the **reCAPTCHA Enterprise site key** field. The Firebase App Check registration uses the site key; do not paste a service-account credential here.
3. Put the same public site key in `APP_CHECK_RECAPTCHA_ENTERPRISE_SITE_KEY` in `assets/js/firebase/config.js`.
4. Deploy the updated site code with `FIRESTORE_APP_CHECK_ENFORCED = false` while monitoring initial App Check requests.
5. In Firebase Console → **App Check → APIs → Cloud Firestore**, monitor requests, then select **Enforce** after confirming the AEGIS app is sending valid tokens.
6. After Firestore App Check enforcement is enabled and the corrected Firestore rules have been deployed successfully, set `FIRESTORE_APP_CHECK_ENFORCED = true` in `assets/js/firebase/config.js` and deploy the site code.

The form is gated until the Enterprise site key is configured and both Firestore and Cloud Storage App Check enforcement are enabled. Firestore App Check enforcement has been confirmed by the project owner; Storage enforcement must be enabled separately before the completed-document upload can be activated. App Check helps reduce abuse but cannot eliminate every automated submission. Admins can inspect application records in Firebase Console → Firestore Database → `editorialApplications` and retrieve attached acknowledgement documents from the private Storage bucket using an authorised administrator account. The completed Word form is stored at `editorial-applications/{applicationId}/completed-acknowledgement.docx`; no public download URL is created. The acknowledgement trigger source is prepared but is not deployed while the project is on Spark. Until Blaze is approved, the Resend secrets are configured and `sendEditorialApplicationAcknowledgement` is deployed, new application documents remain queued and no automatic email letter is sent. The current site does not yet provide a web-based application-review dashboard.

## Deploy Firestore rules and indexes on Spark

Install Node.js 22+ and the Firebase CLI, then run from the repository root:

~~~bash
npm install --global firebase-tools@15.40.0
firebase login
firebase use aegis-journal-77b8e
firebase deploy --only firestore:rules,firestore:indexes
~~~

This deploys the database access policy and indexes. It does not require creating collections manually.

## Cloud Functions and Storage are gated by Blaze

The project currently uses Spark. Firebase requires Blaze for Cloud Functions deployments and Cloud Storage access, including default Storage buckets. The manuscript-upload code and rules are prepared but no function or bucket has been deployed by this repository change. Editorial Board application intake stores its form data in Firestore, but the completed acknowledgement document requires Cloud Storage; the full upload flow therefore requires Blaze.

### Activate private editorial application document uploads

The public application form requires the applicant to download, complete and upload the AEGIS acknowledgement .docx form. Uploads are stored privately; the public browser never receives a download URL.

After the billing owner approves Blaze:

1. Open Firebase Console → **Build → Storage** and provision the default bucket for aegis-journal-77b8e. Keep the selected region consistent with the journal's data-residency decision.
2. Open Firebase Console → **App Check → APIs → Cloud Storage**, monitor valid requests from the AEGIS site, then select **Enforce**. This is separate from Firestore App Check enforcement.
3. After Storage App Check enforcement is active, change FIREBASE_STORAGE_APP_CHECK_ENFORCED to true in assets/js/firebase/config.js and deploy the site. The application form deliberately remains disabled while this flag is false.
4. Deploy the private bucket rules from the repository root:

~~~bash
firebase deploy --only firestore:rules,storage
~~~

The rules allow an unauthenticated applicant to create only one fixed-name .docx object per generated application ID, with the expected Word MIME type and a maximum size of 5 MB. Only users with the administrator custom claim can read these files. Updates and deletes are denied. The Storage upload must succeed before the Firestore application record is created; the success message is shown only after both operations complete.

Do not make the bucket or applicant documents public. Do not disable App Check to troubleshoot upload failures. On Spark, Cloud Storage calls fail; upgrade and provision the bucket before activating the form.

Before upgrading:
- Obtain explicit approval from the Firebase project/billing owner.
- Link a billing account.
- Configure budget alerts and Cloud Run spend caps. Alerts alone do not stop charges.
- Confirm Storage bucket location and Functions region.

After Blaze is approved and the Storage bucket is provisioned, install the Functions package dependencies (including the TypeScript compiler) from the repository root before deploying. This avoids the `tsc: command not found` predeploy error:

~~~bash
npm --prefix functions install --include=dev
~~~

Then set the required server-only secrets:

~~~bash
firebase functions:secrets:set AEGIS_BOOTSTRAP_ADMIN_EMAIL
firebase functions:secrets:set AEGIS_RESEND_API_KEY
firebase functions:secrets:set AEGIS_RESEND_FROM
~~~

Then deploy:

~~~bash
firebase deploy --only storage,functions
~~~

The first secret is the exact email address of the intended first administrator. The second is the Resend API key. The third is a verified sender identity for the journal. These values belong in Firebase Secret Manager only; never paste them into GitHub or browser JavaScript.

## Deploy the editorial application acknowledgement letter

The public application form stores a separate `acknowledgementEmail` recipient, the applicant's `mobileNumber`, and `acknowledgementEmailStatus: queued`. A trusted Firestore create trigger, `sendEditorialApplicationAcknowledgement`, is prepared in `functions/src/index.ts`.

This trigger sends a formal receipt letter through Resend. It confirms receipt only and does not imply appointment. It uses a stable Resend idempotency key for retry safety. Resend documents idempotency keys for email requests and Firebase documents at-least-once delivery for retried event-driven functions. Keep the letter body and payload stable for retries.

**The trigger cannot be deployed on the current Spark plan.** After the project owner approves Blaze and configures the verified Resend sender:

~~~bash
firebase functions:secrets:set AEGIS_RESEND_API_KEY
firebase functions:secrets:set AEGIS_RESEND_FROM
firebase deploy --only functions:sendEditorialApplicationAcknowledgement
~~~

The sender secret should be a verified Resend identity, for example `AEGIS Editorial Office <service@siteracademynorge.no>`. Never put the Resend API key in browser JavaScript or GitHub. After deployment, monitor Cloud Functions logs and check that new documents change from `acknowledgementEmailStatus: queued` to `sent`. Applications submitted before the trigger is deployed remain queued; they are not automatically replayed by an `onDocumentCreated` trigger. The editorial office will need a controlled resend/backfill procedure for any earlier pending records.

## First administrator

After Functions are deployed, create an author account in the Firebase Authentication flow, verify its email, and ensure its `users/{uid}` profile exists. Sign in with that verified account and invoke the `bootstrapFirstAdmin` callable once. The function compares the signed-in address with the server-side bootstrap secret and creates a one-time lock document at `system/bootstrap`. Sign out and sign in again to refresh the administrator claim.

Do not edit a user's role field directly in Firestore Console or from browser code. Only trusted Admin SDK functions may assign roles.

## Current implementation boundary

This commit adds Firebase configuration, Auth helper functions, Firestore and Storage Rules, indexes, schema notes and the first server-side editorial functions. The current author/reviewer/admin dashboards still call the old Supabase client. They are intentionally not switched to Firebase in this step because a partial cutover would break dashboard operations while Cloud Functions and Storage are unavailable on Spark.

The Firebase portal migration must be completed and tested before the public portal is re-enabled. Do not accept production manuscripts until signup, email verification, private PDF upload/download, round-based reviewer access, two-reviewer decision controls, published article visibility, backup/restore and role-based rules have passed end-to-end tests.
