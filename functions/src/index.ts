import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { defineSecret } from "firebase-functions/params";
import { HttpsError, onCall, type CallableRequest } from "firebase-functions/v2/https";
import { onDocumentCreated } from "firebase-functions/v2/firestore";

initializeApp();

const db = getFirestore();
const auth = getAuth();
const REGION = "europe-west1";
const APP_URL = "https://aegis.siteracademynorge.no/portal/";

const BOOTSTRAP_ADMIN_EMAIL = defineSecret("AEGIS_BOOTSTRAP_ADMIN_EMAIL");
const RESEND_API_KEY = defineSecret("AEGIS_RESEND_API_KEY");
const RESEND_FROM = defineSecret("AEGIS_RESEND_FROM");

// App Check enforcement must be enabled on each callable after the production web app
// has been registered with reCAPTCHA Enterprise and the client SDK initializes App Check.

type Caller = { uid: string; email: string };

function payloadOf(request: CallableRequest<unknown>): Record<string, unknown> {
  if (!request.data || typeof request.data !== "object" || Array.isArray(request.data)) {
    throw new HttpsError("invalid-argument", "A valid request body is required.");
  }
  return request.data as Record<string, unknown>;
}

function requireAuthenticated(request: CallableRequest<unknown>): Caller {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Please sign in before using this function.");
  }
  if (request.auth.token.email_verified !== true) {
    throw new HttpsError("failed-precondition", "Verify your email address before continuing.");
  }
  const email = typeof request.auth.token.email === "string" ? request.auth.token.email.toLowerCase() : "";
  return { uid: request.auth.uid, email };
}

async function requireAdmin(request: CallableRequest<unknown>): Promise<Caller> {
  const caller = requireAuthenticated(request);
  if (request.auth?.token.role !== "admin") {
    throw new HttpsError("permission-denied", "Administrator access is required.");
  }
  const profile = await db.collection("users").doc(caller.uid).get();
  if (!profile.exists || profile.data()?.role !== "admin") {
    throw new HttpsError("permission-denied", "Administrator access is not active for this account.");
  }
  return caller;
}

async function requireReviewer(request: CallableRequest<unknown>): Promise<Caller> {
  const caller = requireAuthenticated(request);
  if (request.auth?.token.role !== "reviewer") {
    throw new HttpsError("permission-denied", "An approved reviewer account is required.");
  }
  const profile = await db.collection("users").doc(caller.uid).get();
  if (!profile.exists || profile.data()?.role !== "reviewer" || profile.data()?.approvalStatus !== "approved") {
    throw new HttpsError("permission-denied", "Your reviewer account is not currently approved.");
  }
  return caller;
}

function requiredText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string") {
    throw new HttpsError("invalid-argument", `${field} is required.`);
  }
  const text = value.trim();
  if (!text || text.length > maxLength) {
    throw new HttpsError("invalid-argument", `${field} must contain between 1 and ${maxLength} characters.`);
  }
  return text;
}

function emailIsValid(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character] || character);
}

async function sendEmail(
  to: string,
  subject: string,
  html: string,
  idempotencyKey?: string
): Promise<void> {
  const apiKey = RESEND_API_KEY.value();
  const from = RESEND_FROM.value();
  if (!apiKey || !from) {
    throw new HttpsError("failed-precondition", "The AEGIS email service is not configured.");
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {})
    },
    body: JSON.stringify({ from, to: [to], subject, html })
  });

  if (!response.ok) {
    await response.text().catch(() => "");
    logger.error("Resend delivery failed", { status: response.status });
    throw new HttpsError("unavailable", "Email delivery could not be confirmed. Contact the AEGIS editorial office.");
  }
}

/**
 * Send a formal receipt letter to the applicant's separately selected acknowledgement address.
 * Firestore event delivery is at-least-once; a stable Resend idempotency key prevents duplicate
 * messages if the function retries after an ambiguous network response.
 *
 * Requires Blaze, deployed Cloud Functions, and the two Resend secrets.
 */
export const sendEditorialApplicationAcknowledgement = onDocumentCreated(
  {
    document: "editorialApplications/{applicationId}",
    region: REGION,
    retry: true,
    maxInstances: 2,
    secrets: [RESEND_API_KEY, RESEND_FROM]
  },
  async (event) => {
    const snapshot = event.data;
    if (!snapshot) return;

    const application = snapshot.data();
    if (application.acknowledgementEmailStatus === "sent") return;

    const recipient = typeof application.acknowledgementEmail === "string"
      ? application.acknowledgementEmail.trim().toLowerCase()
      : "";
    const applicantName = typeof application.fullName === "string"
      ? application.fullName.trim()
      : "Applicant";
    const applicationId = event.params.applicationId;

    if (!recipient || !emailIsValid(recipient)) {
      await snapshot.ref.update({
        acknowledgementEmailStatus: "failed",
        acknowledgementEmailFailureCode: "invalid_recipient",
        acknowledgementEmailUpdatedAt: FieldValue.serverTimestamp()
      });
      logger.error("Editorial application acknowledgement has an invalid recipient", { applicationId });
      return;
    }

    const safeName = escapeHtml(applicantName);
    const safeReference = escapeHtml(applicationId);
    const html = `
      <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;color:#172536;line-height:1.65">
        <p>Dear ${safeName},</p>
        <p>Thank you for submitting your application for consideration for an editorial position with the <strong>Journal of Adaptive and Explainable General Intelligence Systems (AEGIS)</strong>, published by SITER Academy, Norway.</p>
        <p>This letter confirms that the AEGIS Editorial Office has received and recorded your application.</p>
        <p><strong>Application reference:</strong> ${safeReference}</p>
        <p>Your application will be assessed against the journal's published editorial selection criteria. The editorial office may contact you if further information or verification is required.</p>
        <p><strong>Please note:</strong> this is an acknowledgement of receipt only. It is not an offer, appointment, acceptance decision or guarantee of selection to the AEGIS Editorial Board.</p>
        <p>Please retain this reference number for future correspondence. For questions, contact <a href="mailto:service@siteracademynorge.no">service@siteracademynorge.no</a>.</p>
        <p>Yours sincerely,<br><strong>AEGIS Editorial Office</strong><br>SITER Academy, Norway<br><a href="https://aegis.siteracademynorge.no/">aegis.siteracademynorge.no</a></p>
      </div>`;

    try {
      await sendEmail(
        recipient,
        "AEGIS Journal | Editorial Board application acknowledgement",
        html,
        `aegis-editorial-acknowledgement-${applicationId}`
      );
      await snapshot.ref.update({
        acknowledgementEmailStatus: "sent",
        acknowledgementEmailSentAt: FieldValue.serverTimestamp(),
        acknowledgementEmailUpdatedAt: FieldValue.serverTimestamp()
      });
      logger.info("Editorial application acknowledgement sent", { applicationId });
    } catch (error) {
      logger.error("Editorial application acknowledgement delivery failed", { applicationId, error });
      throw error;
    }
  }
);

function score(value: unknown, field: string): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 5) {
    throw new HttpsError("invalid-argument", `${field} must be an integer from 1 to 5.`);
  }
  return number;
}

/**
 * One-time first-administrator bootstrap.
 * Configure AEGIS_BOOTSTRAP_ADMIN_EMAIL as a Firebase Functions secret before deployment.
 * The function can succeed only once, and the invited account must have a verified email.
 */
export const bootstrapFirstAdmin = onCall(
  { region: REGION, maxInstances: 1, enforceAppCheck: true, secrets: [BOOTSTRAP_ADMIN_EMAIL] },
  async (request) => {
    const caller = requireAuthenticated(request);
    const allowedEmail = BOOTSTRAP_ADMIN_EMAIL.value().trim().toLowerCase();
    if (!allowedEmail || caller.email !== allowedEmail) {
      throw new HttpsError("permission-denied", "This account is not authorised for the initial administrator setup.");
    }

    const userRef = db.collection("users").doc(caller.uid);
    const bootstrapRef = db.doc("system/bootstrap");
    await db.runTransaction(async (transaction) => {
      const [bootstrapSnapshot, userSnapshot] = await Promise.all([
        transaction.get(bootstrapRef),
        transaction.get(userRef)
      ]);
      if (bootstrapSnapshot.exists) {
        throw new HttpsError("failed-precondition", "The initial administrator has already been configured.");
      }
      if (!userSnapshot.exists || userSnapshot.data()?.role !== "author") {
        throw new HttpsError("failed-precondition", "Create and verify your AEGIS author account before bootstrapping the administrator.");
      }
      transaction.update(userRef, {
        role: "admin",
        approvalStatus: "approved",
        updatedAt: FieldValue.serverTimestamp()
      });
      transaction.create(bootstrapRef, {
        uid: caller.uid,
        email: caller.email,
        completedAt: FieldValue.serverTimestamp()
      });
    });

    await auth.setCustomUserClaims(caller.uid, { role: "admin" });
    return { success: true, message: "Initial administrator role assigned. Sign out and sign in again to refresh your access token." };
  }
);

/** Create an approved reviewer and send separate verification and password-setup links. */
export const adminCreateReviewer = onCall(
  { region: REGION, maxInstances: 3, enforceAppCheck: true, secrets: [RESEND_API_KEY, RESEND_FROM] },
  async (request) => {
    await requireAdmin(request);
    const data = payloadOf(request);
    const fullName = requiredText(data.fullName, "Reviewer full name", 160);
    const email = requiredText(data.email, "Reviewer email", 254).toLowerCase();
    const expertise = requiredText(data.expertiseKeywords, "Reviewer expertise", 1200);
    if (!emailIsValid(email)) {
      throw new HttpsError("invalid-argument", "Enter a valid reviewer email address.");
    }

    const created = await auth.createUser({
      email,
      displayName: fullName,
      emailVerified: false,
      disabled: false
    });

    try {
      await auth.setCustomUserClaims(created.uid, { role: "reviewer" });
      await db.collection("users").doc(created.uid).set({
        uid: created.uid,
        email,
        fullName,
        role: "reviewer",
        approvalStatus: "approved",
        expertiseKeywords: expertise,
        publicProfile: false,
        invitedAt: FieldValue.serverTimestamp(),
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });

      const actionSettings = { url: APP_URL, handleCodeInApp: false };
      const [verificationLink, passwordLink] = await Promise.all([
        auth.generateEmailVerificationLink(email, actionSettings),
        auth.generatePasswordResetLink(email, actionSettings)
      ]);

      await sendEmail(
        email,
        "AEGIS Journal | Reviewer invitation",
        `<p>Dear ${escapeHtml(fullName)},</p>
         <p>You have been invited to serve as a reviewer for the AEGIS Journal.</p>
         <p><a href="${verificationLink}">Verify your email address</a></p>
         <p><a href="${passwordLink}">Set your account password</a></p>
         <p>Complete both steps before signing in to the AEGIS Editorial Portal. Please keep manuscript and reviewer information confidential.</p>
         <p>AEGIS Editorial Office<br>SITER Academy, Norway</p>`
      );

      return { success: true, reviewerId: created.uid, message: "Reviewer account created and invitation email sent." };
    } catch (error) {
      // Roll back the newly-created account if profile or invitation setup fails.
      await db.collection("users").doc(created.uid).delete().catch(() => undefined);
      await auth.deleteUser(created.uid).catch(() => undefined);
      logger.error("Reviewer invitation setup failed", { reviewerId: created.uid, error });
      if (error instanceof HttpsError) throw error;
      throw new HttpsError("internal", "The reviewer account could not be completed. No invitation was confirmed.");
    }
  }
);

/** Assign exactly two distinct approved reviewers and open a new review round atomically. */
export const assignReviewers = onCall(
  { region: REGION, maxInstances: 3, enforceAppCheck: true },
  async (request) => {
    await requireAdmin(request);
    const data = payloadOf(request);
    const manuscriptId = requiredText(data.manuscriptId, "Manuscript ID", 160);
    if (!Array.isArray(data.reviewerIds) || data.reviewerIds.length !== 2) {
      throw new HttpsError("invalid-argument", "Select exactly two independent reviewers.");
    }
    const reviewerIds = data.reviewerIds.map((value) => requiredText(value, "Reviewer ID", 160));
    if (reviewerIds[0] === reviewerIds[1]) {
      throw new HttpsError("invalid-argument", "The two reviewers must be different people.");
    }

    const manuscriptRef = db.collection("manuscripts").doc(manuscriptId);
    const reviewerRefs = reviewerIds.map((uid) => db.collection("users").doc(uid));
    const roundNumber = await db.runTransaction(async (transaction) => {
      const manuscriptSnapshot = await transaction.get(manuscriptRef);
      const reviewerSnapshots = await Promise.all(reviewerRefs.map((ref) => transaction.get(ref)));
      if (!manuscriptSnapshot.exists) throw new HttpsError("not-found", "Manuscript not found.");
      const manuscript = manuscriptSnapshot.data()!;
      if (!["Submitted", "Revisions Required"].includes(String(manuscript.status))) {
        throw new HttpsError("failed-precondition", "Reviewers can be assigned only to a submitted manuscript or a manuscript awaiting revision.");
      }
      reviewerSnapshots.forEach((snapshot, index) => {
        const reviewer = snapshot.data();
        if (!snapshot.exists || reviewer?.role !== "reviewer" || reviewer?.approvalStatus !== "approved") {
          throw new HttpsError("failed-precondition", `Reviewer ${index + 1} is not an approved reviewer account.`);
        }
      });

      const nextRound = Number(manuscript.reviewRound || 0) + 1;
      const now = FieldValue.serverTimestamp();
      reviewerIds.forEach((reviewerId, index) => {
        const assignmentId = `${manuscriptId}_${reviewerId}_${nextRound}`;
        transaction.create(db.collection("reviewerAssignments").doc(assignmentId), {
          manuscriptId,
          reviewerId,
          roundNumber: nextRound,
          assignedAt: now,
          status: "assigned"
        });
        transaction.set(manuscriptRef.collection("currentReviewers").doc(reviewerId), {
          reviewerId,
          roundNumber: nextRound,
          assignedAt: now
        });
      });
      transaction.update(manuscriptRef, {
        status: "Under Review",
        reviewRound: nextRound,
        updatedAt: now
      });
      return nextRound;
    });

    return { success: true, roundNumber, reviewerIds };
  }
);

/** Store a review only when the reviewer is assigned to the manuscript's active review round. */
export const submitReviewerReview = onCall(
  { region: REGION, maxInstances: 5, enforceAppCheck: true },
  async (request) => {
    const caller = await requireReviewer(request);
    const data = payloadOf(request);
    const manuscriptId = requiredText(data.manuscriptId, "Manuscript ID", 160);
    const recommendation = requiredText(data.recommendation, "Recommendation", 40);
    const allowedRecommendations = ["Accept", "Minor Revisions", "Major Revisions", "Reject"];
    if (!allowedRecommendations.includes(recommendation)) {
      throw new HttpsError("invalid-argument", "Select a valid review recommendation.");
    }
    if (data.conflictFree !== true) {
      throw new HttpsError("failed-precondition", "Confirm that no disqualifying conflict of interest exists before submitting the review.");
    }

    const confidentialComments = requiredText(data.confidentialComments, "Confidential comments to the editor", 10000);
    const authorComments = requiredText(data.authorComments, "Comments to the author", 10000);
    const scores = {
      originality: score(data.originality, "Originality score"),
      methodology: score(data.methodology, "Methodology score"),
      clarity: score(data.clarity, "Clarity score"),
      significance: score(data.significance, "Significance score")
    };

    const manuscriptRef = db.collection("manuscripts").doc(manuscriptId);
    const reviewerMarkerRef = manuscriptRef.collection("currentReviewers").doc(caller.uid);
    const reviewRound = await db.runTransaction(async (transaction) => {
      const [manuscriptSnapshot, markerSnapshot] = await Promise.all([
        transaction.get(manuscriptRef),
        transaction.get(reviewerMarkerRef)
      ]);
      if (!manuscriptSnapshot.exists || !markerSnapshot.exists) {
        throw new HttpsError("permission-denied", "This manuscript is not assigned to your reviewer account.");
      }
      const manuscript = manuscriptSnapshot.data()!;
      const marker = markerSnapshot.data()!;
      if (manuscript.status !== "Under Review" || marker.roundNumber !== manuscript.reviewRound) {
        throw new HttpsError("failed-precondition", "This review round is no longer active.");
      }

      const round = Number(manuscript.reviewRound);
      const reviewRef = db.collection("reviews").doc(`${manuscriptId}_${round}_${caller.uid}`);
      const existingReview = await transaction.get(reviewRef);
      if (existingReview.exists) {
        throw new HttpsError("already-exists", "A review has already been submitted for this round.");
      }
      transaction.create(reviewRef, {
        manuscriptId,
        reviewerId: caller.uid,
        roundNumber: round,
        recommendation,
        confidentialComments,
        authorComments,
        scores,
        conflictFree: true,
        submittedAt: FieldValue.serverTimestamp()
      });
      return round;
    });

    return { success: true, roundNumber: reviewRound, message: "Your review has been securely submitted." };
  }
);

/** Commit a final editorial decision only after both active-round reviews are complete. */
export const recordEditorialDecision = onCall(
  { region: REGION, maxInstances: 3, enforceAppCheck: true, secrets: [RESEND_API_KEY, RESEND_FROM] },
  async (request) => {
    await requireAdmin(request);
    const data = payloadOf(request);
    const manuscriptId = requiredText(data.manuscriptId, "Manuscript ID", 160);
    const decision = requiredText(data.decision, "Editorial decision", 40);
    const authorMessage = requiredText(data.authorMessage, "Author decision letter", 10000);
    const internalNotes = typeof data.internalNotes === "string" ? data.internalNotes.trim().slice(0, 10000) : "";
    if (!["Accepted", "Revisions Required", "Rejected"].includes(decision)) {
      throw new HttpsError("invalid-argument", "Select a valid final editorial decision.");
    }

    const manuscriptRef = db.collection("manuscripts").doc(manuscriptId);
    const currentReviewers = await manuscriptRef.collection("currentReviewers").get();
    if (currentReviewers.size !== 2) {
      throw new HttpsError("failed-precondition", "Exactly two current reviewers must be assigned before a final decision.");
    }

    const commitResult = await db.runTransaction(async (transaction) => {
      const manuscriptSnapshot = await transaction.get(manuscriptRef);
      if (!manuscriptSnapshot.exists) throw new HttpsError("not-found", "Manuscript not found.");
      const manuscript = manuscriptSnapshot.data()!;
      const round = Number(manuscript.reviewRound || 0);
      if (manuscript.status !== "Under Review" || round < 1) {
        throw new HttpsError("failed-precondition", "The manuscript is not in an active review round.");
      }

      const markerSnapshots = await Promise.all(currentReviewers.docs.map((document) => transaction.get(document.ref)));
      const reviewerIds = markerSnapshots
        .filter((snapshot) => snapshot.exists && snapshot.data()?.roundNumber === round)
        .map((snapshot) => String(snapshot.data()?.reviewerId || snapshot.id));
      if (reviewerIds.length !== 2) {
        throw new HttpsError("failed-precondition", "The current reviewer assignments changed. Refresh the dashboard and try again.");
      }

      const reviewRefs = reviewerIds.map((reviewerId) =>
        db.collection("reviews").doc(`${manuscriptId}_${round}_${reviewerId}`)
      );
      const reviewSnapshots = await Promise.all(reviewRefs.map((ref) => transaction.get(ref)));
      if (reviewSnapshots.some((snapshot) => !snapshot.exists || snapshot.data()?.conflictFree !== true)) {
        throw new HttpsError("failed-precondition", "Both current reviewers must submit a conflict-free review before a final decision.");
      }

      const now = FieldValue.serverTimestamp();
      const authorId = String(manuscript.authorId || "");
      const decisionRef = db.collection("editorialDecisions").doc(`${manuscriptId}_${round}`);
      const feedbackRef = db.collection("authorFeedback").doc(`${manuscriptId}_${round}`);
      const releasedReviews = reviewSnapshots.map((snapshot) => ({
        reviewerId: snapshot.data()!.reviewerId,
        recommendation: snapshot.data()!.recommendation,
        authorComments: snapshot.data()!.authorComments,
        scores: snapshot.data()!.scores
      }));

      transaction.create(decisionRef, {
        manuscriptId,
        authorId,
        roundNumber: round,
        decision,
        authorMessage,
        internalNotes,
        decidedAt: now
      });
      transaction.create(feedbackRef, {
        manuscriptId,
        authorId,
        roundNumber: round,
        decision,
        authorMessage,
        reviewerFeedback: releasedReviews,
        releasedAt: now
      });
      transaction.update(manuscriptRef, {
        status: decision,
        updatedAt: now,
        finalDecisionAt: now
      });
      return { authorId, decision, title: String(manuscript.title || "Your AEGIS manuscript"), round };
    });

    let emailSent = false;
    try {
      const authorRecord = await auth.getUser(commitResult.authorId);
      if (authorRecord.email) {
        await sendEmail(
          authorRecord.email,
          `AEGIS manuscript decision: ${commitResult.decision}`,
          `<p>Dear ${escapeHtml(authorRecord.displayName || "Author")},</p>
           <p>An editorial decision has been recorded for <strong>${escapeHtml(commitResult.title)}</strong>.</p>
           <p><strong>Decision:</strong> ${escapeHtml(commitResult.decision)}</p>
           <p>${escapeHtml(authorMessage).replace(/\n/g, "<br>")}</p>
           <p>Sign in to the AEGIS Editorial Portal to review the decision and released reviewer feedback.</p>
           <p>AEGIS Editorial Office<br>SITER Academy, Norway</p>`
        );
        emailSent = true;
      }
    } catch (error) {
      logger.error("Editorial decision email could not be delivered", { manuscriptId, error });
    }

    return {
      success: true,
      decision: commitResult.decision,
      roundNumber: commitResult.round,
      emailSent,
      message: emailSent
        ? "Decision saved and author notification sent."
        : "Decision saved. The author notification could not be confirmed; check the email service configuration."
    };
  }
);
