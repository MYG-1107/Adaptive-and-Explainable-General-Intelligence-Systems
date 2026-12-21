import { collection, doc, serverTimestamp, setDoc } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { getToken } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app-check.js";
import { ref, uploadBytes } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-storage.js";
import {
  firebaseAppCheck,
  firebaseStorage,
  firestore,
  isFirebaseConfigured,
  FIRESTORE_APP_CHECK_ENFORCED,
  FIREBASE_STORAGE_APP_CHECK_ENFORCED,
  FIREBASE_STORAGE_REQUIRES_BLAZE
} from "./firebase/config.js";

const form = document.getElementById("editorial-application-form");
const statusNode = document.getElementById("editorial-application-status");
const submitButton = document.getElementById("editorial-application-submit");
const invitationStatus = document.getElementById("app-invitation-status");
const acknowledgementUploadField = document.getElementById("app-acknowledgement-upload-field");
const acknowledgementFileInput = document.getElementById("app-acknowledgement-document");
const field = (id) => document.getElementById(id);
const value = (id) => String(field(id)?.value || "").trim();
const ACCEPTED_INVITATION = "Formal invitation received — accepted";
const MAX_ACKNOWLEDGEMENT_BYTES = 10 * 1024 * 1024;

function setStatus(message, kind = "") {
  if (!statusNode) return;
  statusNode.textContent = message;
  statusNode.className = ("form-note " + kind).trim();
}

function setBusy(busy) {
  if (!submitButton) return;
  submitButton.disabled = busy || !isFirebaseConfigured || !firebaseAppCheck || !FIRESTORE_APP_CHECK_ENFORCED;
  submitButton.textContent = busy ? "Submitting application…" : "Submit application to AEGIS";
}

function syncAcknowledgementUploadField() {
  if (!acknowledgementUploadField || !acknowledgementFileInput) return;
  const accepted = value("app-invitation-status") === ACCEPTED_INVITATION;
  const uploadReady = !FIREBASE_STORAGE_REQUIRES_BLAZE || FIREBASE_STORAGE_APP_CHECK_ENFORCED;
  const help = field("app-acknowledgement-document-help");
  acknowledgementUploadField.hidden = !accepted;
  acknowledgementFileInput.disabled = !accepted || !uploadReady;
  acknowledgementFileInput.required = accepted && uploadReady;
  if (help) {
    help.textContent = accepted && !uploadReady
      ? "Online document upload is not active yet. Please send the completed, signed document to service@siteracademynorge.no and contact the editorial office before submitting this appointment acceptance."
      : "Required only when you have received and accepted a formal Editorial Board Member appointment. Accepted formats: DOCX or PDF. Maximum file size: 10 MB.";
  }
  if (!accepted) acknowledgementFileInput.value = "";
}

function isHttpsUrl(input) {
  if (!input) return true;
  try {
    return new URL(input).protocol === "https:";
  } catch {
    return false;
  }
}

function collectApplication() {
  const recentPublications = [
    value("app-publication-1"),
    value("app-publication-2"),
    value("app-publication-3"),
    value("app-publication-4"),
    value("app-publication-5")
  ].filter(Boolean);

  const data = {
    fullName: value("app-full-name"),
    academicDesignation: value("app-designation"),
    institution: value("app-institution"),
    country: value("app-country"),
    mobileNumber: value("app-mobile-number").replace(/[^+0-9(). -]/g, ""),
    acknowledgementEmail: value("app-acknowledgement-email").toLowerCase(),
    orcidProfile: value("app-orcid"),
    googleScholarProfile: value("app-google-scholar"),
    recentPublications,
    researchSpecialisation: value("app-research-specialisation"),
    editorialExperience: value("app-editorial-experience"),
    otherEditorialMemberships: value("app-board-memberships"),
    institutionalEmail: value("app-institutional-email").toLowerCase(),
    invitationStatus: value("app-invitation-status"),
    invitationResponse: value("app-invitation-response"),
    confidentialityConfirmed: Boolean(field("app-confidentiality")?.checked),
    accuracyConfirmed: Boolean(field("app-accuracy")?.checked),
    availabilityConfirmed: Boolean(field("app-availability")?.checked),
    privacyAcknowledged: Boolean(field("app-privacy")?.checked),
    privacyNoticeVersion: "2026-12-21",
    applicationStatus: "received",
    acknowledgementEmailStatus: "queued",
    acknowledgementDocumentPath: "",
    acknowledgementDocumentContentType: "",
    acknowledgementDocumentSizeBytes: 0,
    acknowledgementDocumentStatus: "not_required",
    source: "apply-for-editorial-board",
    submittedAt: serverTimestamp()
  };

  if (!isHttpsUrl(data.orcidProfile) || !isHttpsUrl(data.googleScholarProfile)) {
    throw new Error("Institutional, ORCID and Google Scholar profile links must use HTTPS.");
  }
  if (recentPublications.length < 3 || recentPublications.length > 5) {
    throw new Error("Enter at least three recent publications. You may provide up to five.");
  }
  if (!/^[+]?[0-9 ().-]{7,24}$/.test(data.mobileNumber)) {
    throw new Error("Enter a valid mobile number including your international country code.");
  }
  if (!/^[^@ ]+@[^@ ]+[.][^@ ]+$/.test(data.acknowledgementEmail)) {
    throw new Error("Enter a valid email address for your acknowledgement letter.");
  }
  if (!data.confidentialityConfirmed || !data.accuracyConfirmed ||
      !data.availabilityConfirmed || !data.privacyAcknowledged) {
    throw new Error("Please confirm all required declarations before submitting.");
  }
  if (data.invitationStatus === ACCEPTED_INVITATION &&
      FIREBASE_STORAGE_REQUIRES_BLAZE && !FIREBASE_STORAGE_APP_CHECK_ENFORCED) {
    throw new Error("Secure document upload is not active yet. Please send the completed and signed acknowledgement to service@siteracademynorge.no and contact the AEGIS Editorial Office. Your online application has not been submitted.");
  }
  if (data.invitationStatus === ACCEPTED_INVITATION && !acknowledgementFileInput?.files?.[0]) {
    throw new Error("Please upload the completed and signed Editorial Board Member acknowledgement document.");
  }
  return data;
}

function getAcknowledgementFileDetails(file) {
  if (!file) return null;
  const extension = String(file.name || "").split(".").pop().toLowerCase();
  const allowed = {
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    pdf: "application/pdf"
  };
  if (!Object.prototype.hasOwnProperty.call(allowed, extension)) {
    throw new Error("Upload the completed acknowledgement as a Word document (.docx) or PDF (.pdf).");
  }
  if (!file.size || file.size > MAX_ACKNOWLEDGEMENT_BYTES) {
    throw new Error("The acknowledgement document must be smaller than 10 MB.");
  }
  if (file.type && file.type !== allowed[extension] && file.type !== "application/octet-stream") {
    throw new Error("The selected file type does not match its file extension. Please choose a DOCX or PDF document.");
  }
  return { extension, contentType: allowed[extension] };
}

function createUploadId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return "upload-" + Date.now().toString(36) + "-" + Math.random().toString(16).slice(2);
}

async function uploadAcknowledgementDocument(file) {
  const details = getAcknowledgementFileDetails(file);
  if (!details) return null;
  if (FIREBASE_STORAGE_REQUIRES_BLAZE && !FIREBASE_STORAGE_APP_CHECK_ENFORCED) {
    throw new Error("Secure acknowledgement uploads are not available yet. Please contact the AEGIS Editorial Office to arrange submission. Your application has not been submitted.");
  }
  if (!firebaseStorage || !firebaseAppCheck) {
    throw new Error("Secure document upload is not configured. Please contact the AEGIS Editorial Office. Your application has not been submitted.");
  }

  const uploadPath = "editorialApplications/" + createUploadId() + "/acknowledgement." + details.extension;
  await uploadBytes(ref(firebaseStorage, uploadPath), file, {
    contentType: details.contentType,
    customMetadata: {
      documentPurpose: "editorial-board-member-appointment-acknowledgement",
      source: "apply-for-editorial-board"
    }
  });
  return {
    acknowledgementDocumentPath: uploadPath,
    acknowledgementDocumentContentType: details.contentType,
    acknowledgementDocumentSizeBytes: file.size,
    acknowledgementDocumentStatus: "uploaded"
  };
}

if (form && submitButton) {
  if (!isFirebaseConfigured) {
    setStatus("The AEGIS application service is not available right now. Please contact the editorial office.", "error");
    submitButton.disabled = true;
  } else if (!firebaseAppCheck) {
    setStatus("Secure application submission is being configured. Please contact the editorial office for assistance.", "error");
    submitButton.disabled = true;
  } else if (!FIRESTORE_APP_CHECK_ENFORCED) {
    setStatus("Secure application submission is being configured. Please contact the editorial office for assistance.", "error");
    submitButton.disabled = true;
  } else {
    setStatus("Please complete the required fields and declarations. A confirmation message will appear after your application is successfully received.");
    setBusy(false);
  }

  syncAcknowledgementUploadField();
  invitationStatus?.addEventListener("change", syncAcknowledgementUploadField);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;

    if (value("app-website")) {
      setStatus("Thank you. Your application could not be processed. Please contact the editorial office if you need assistance.", "error");
      return;
    }

    if (!isFirebaseConfigured || !firebaseAppCheck || !FIRESTORE_APP_CHECK_ENFORCED) {
      setStatus("Secure application submission is not active yet. Please contact service@siteracademynorge.no.", "error");
      return;
    }

    setBusy(true);
    setStatus("Checking your details and securely preparing your application…");
    try {
      await getToken(firebaseAppCheck, false);
      const application = collectApplication();
      const selectedFile = acknowledgementFileInput?.files?.[0] || null;
      const documentDetails = await uploadAcknowledgementDocument(selectedFile);
      if (documentDetails) Object.assign(application, documentDetails);

      const applicationReference = doc(collection(firestore, "editorialApplications"));
      await setDoc(applicationReference, application);
      form.reset();
      syncAcknowledgementUploadField();
      setStatus(
        "Your application has been received successfully! Thank you for your interest in contributing to AEGIS. Our editorial office will review your submission and contact you if any further information is needed.",
        "success"
      );
    } catch (error) {
      const code = String(error?.code || "");
      if (code.includes("permission-denied") || code.includes("app-check")) {
        setStatus("We could not complete the secure submission check. Please try again later or contact service@siteracademynorge.no. Your application has not been confirmed.", "error");
      } else if (code.startsWith("storage/")) {
        setStatus("We could not securely upload your acknowledgement document, so your application has not been submitted. Please try again or contact service@siteracademynorge.no.", "error");
      } else if (code.includes("unavailable") || code.includes("network")) {
        setStatus("The application service is temporarily unavailable. Please retry later. Your application has not been confirmed.", "error");
      } else {
        setStatus(error?.message || "Your application could not be submitted. Please contact the AEGIS editorial office.", "error");
      }
    } finally {
      setBusy(false);
    }
  });
}
