import { collection, doc, serverTimestamp, setDoc } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { getToken } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app-check.js";
import { ref as storageRef, uploadBytes } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-storage.js";
import {
  firebaseAppCheck,
  firebaseStorage,
  firestore,
  isFirebaseConfigured,
  FIRESTORE_APP_CHECK_ENFORCED,
  FIREBASE_STORAGE_APP_CHECK_ENFORCED
} from "./firebase/config.js";

const form = document.getElementById("editorial-application-form");
const statusNode = document.getElementById("editorial-application-status");
const successNode = document.getElementById("editorial-application-success");
const submitButton = document.getElementById("editorial-application-submit");
const field = (id) => document.getElementById(id);
const value = (id) => String(field(id)?.value || "").trim();

const ACKNOWLEDGEMENT_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MAX_ACKNOWLEDGEMENT_BYTES = 5 * 1024 * 1024;

function setStatus(message, kind = "") {
  if (!statusNode) return;
  statusNode.textContent = message;
  statusNode.className = ("form-note " + kind).trim();
  statusNode.hidden = false;
}

function storageReady() {
  return Boolean(
    isFirebaseConfigured &&
    firebaseAppCheck &&
    FIRESTORE_APP_CHECK_ENFORCED &&
    FIREBASE_STORAGE_APP_CHECK_ENFORCED
  );
}

function setBusy(busy) {
  if (!submitButton) return;
  submitButton.disabled = busy || !storageReady();
  submitButton.textContent = busy ? "Uploading and submitting…" : "Submit application to AEGIS";
}

function isHttpsUrl(input) {
  if (!input) return true;
  try {
    return new URL(input).protocol === "https:";
  } catch {
    return false;
  }
}

function getAcknowledgementFile() {
  const file = field("app-acknowledgement-file")?.files?.[0];
  if (!file) {
    throw new Error("Please download, complete and attach the AEGIS acknowledgement form.");
  }
  if (!file.name.toLowerCase().endsWith(".docx")) {
    throw new Error("Upload the completed acknowledgement form as a Microsoft Word .docx file.");
  }
  if (file.type && file.type !== ACKNOWLEDGEMENT_MIME) {
    throw new Error("The selected file does not appear to be a valid .docx document.");
  }
  if (file.size <= 0) {
    throw new Error("The selected acknowledgement document is empty.");
  }
  if (file.size > MAX_ACKNOWLEDGEMENT_BYTES) {
    throw new Error("The completed acknowledgement document must be 5 MB or smaller.");
  }
  return file;
}

function collectApplication(acknowledgementFile, storagePath) {
  const recentPublications = [
    value("app-publication-1"),
    value("app-publication-2"),
    value("app-publication-3"),
    value("app-publication-4"),
    value("app-publication-5")
  ].filter(Boolean);

  const applicantResponse = value("app-applicant-response");
  if (applicantResponse.length < 10 || applicantResponse.length > 1200) {
    throw new Error("Please enter a response of at least 10 characters and no more than 1,200 characters.");
  }

  const safeFileName = acknowledgementFile.name
    .replace(/[^A-Za-z0-9._ -]/g, "_")
    .slice(0, 180) || "acknowledgement.docx";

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
    applicantResponse,
    acknowledgementDocument: {
      fileName: safeFileName,
      storagePath,
      contentType: ACKNOWLEDGEMENT_MIME,
      sizeBytes: acknowledgementFile.size
    },
    confidentialityConfirmed: Boolean(field("app-confidentiality")?.checked),
    accuracyConfirmed: Boolean(field("app-accuracy")?.checked),
    availabilityConfirmed: Boolean(field("app-availability")?.checked),
    privacyAcknowledged: Boolean(field("app-privacy")?.checked),
    privacyNoticeVersion: "2026-12-21",
    applicationStatus: "received",
    acknowledgementEmailStatus: "queued",
    source: "apply-for-editorial-board",
    submittedAt: serverTimestamp()
  };

  if (!isHttpsUrl(data.orcidProfile) || !isHttpsUrl(data.googleScholarProfile)) {
    throw new Error("ORCID and Google Scholar profile links must use HTTPS.");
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
  return data;
}

function showSuccess() {
  form.reset();
  const fieldGrid = form.querySelector(".editorial-form-grid");
  if (fieldGrid) fieldGrid.hidden = true;
  form.querySelectorAll(".field-check, .editorial-honeypot").forEach((node) => {
    node.hidden = true;
  });
  if (submitButton) submitButton.hidden = true;
  if (statusNode) statusNode.hidden = true;
  if (successNode) {
    successNode.hidden = false;
    successNode.focus();
    successNode.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}

if (form && submitButton) {
  if (!isFirebaseConfigured) {
    setStatus("The AEGIS application database is not configured. Please contact the editorial office.", "error");
    submitButton.disabled = true;
  } else if (!firebaseAppCheck) {
    setStatus("Secure application verification is not configured yet. Please contact service@siteracademynorge.no.", "error");
    submitButton.disabled = true;
  } else if (!FIRESTORE_APP_CHECK_ENFORCED) {
    setStatus("Secure application verification is not active yet. AEGIS will accept applications after Firestore App Check enforcement is confirmed.", "error");
    submitButton.disabled = true;
  } else if (!FIREBASE_STORAGE_APP_CHECK_ENFORCED) {
    setStatus("Secure document upload is being activated. Applications will open after private file storage and Storage App Check are enabled.", "error");
    submitButton.disabled = true;
  } else {
    setStatus("Complete all required fields, add your response, and upload the filled acknowledgement form before submitting.");
    setBusy(false);
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;

    if (value("app-website")) {
      setStatus("Thank you. Your application could not be processed. Please contact the editorial office if you need assistance.", "error");
      return;
    }

    if (!storageReady()) {
      setStatus("Secure document upload is not active yet. No application has been submitted. Please contact service@siteracademynorge.no.", "error");
      return;
    }

    setBusy(true);
    setStatus("Verifying your submission and securely uploading the completed acknowledgement form…");
    let documentUploaded = false;
    try {
      await getToken(firebaseAppCheck, false);
      const acknowledgementFile = getAcknowledgementFile();
      const applicationRef = doc(collection(firestore, "editorialApplications"));
      const storagePath = "editorial-applications/" + applicationRef.id + "/completed-acknowledgement.docx";
      const fileRef = storageRef(firebaseStorage, storagePath);

      const application = collectApplication(acknowledgementFile, storagePath);
      await uploadBytes(fileRef, acknowledgementFile, {
        contentType: ACKNOWLEDGEMENT_MIME,
        cacheControl: "private, max-age=0, no-store",
        customMetadata: {
          applicationId: applicationRef.id,
          documentType: "completed-acknowledgement"
        }
      });
      documentUploaded = true;

      await setDoc(applicationRef, application);
      showSuccess();
    } catch (error) {
      const code = String(error?.code || "");
      if (code.startsWith("storage/") || code.includes("app-check")) {
        setStatus(
          "We could not securely upload your completed acknowledgement form. Your application has not been submitted. Please try again later or contact service@siteracademynorge.no.",
          "error"
        );
      } else if (documentUploaded) {
        setStatus(
          "Your acknowledgement form was uploaded, but we could not confirm the application record. Please contact service@siteracademynorge.no before submitting again.",
          "error"
        );
      } else if (code.includes("permission-denied")) {
        setStatus("The secure submission check could not be completed. Please retry later or contact service@siteracademynorge.no. No application was confirmed.", "error");
      } else if (code.includes("unavailable") || code.includes("network")) {
        setStatus("The AEGIS submission service is temporarily unavailable. Please retry later. No application was confirmed.", "error");
      } else {
        setStatus(error?.message || "Your application could not be submitted. Please contact the AEGIS editorial office.", "error");
      }
    } finally {
      setBusy(false);
    }
  });
}
