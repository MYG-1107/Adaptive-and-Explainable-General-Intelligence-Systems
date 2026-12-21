import { addDoc, collection, serverTimestamp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { getToken } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app-check.js";
import {
  firebaseAppCheck,
  firestore,
  isFirebaseConfigured,
  FIRESTORE_APP_CHECK_ENFORCED
} from "./firebase/config.js";

const form = document.getElementById("editorial-application-form");
const statusNode = document.getElementById("editorial-application-status");
const submitButton = document.getElementById("editorial-application-submit");
const field = (id) => document.getElementById(id);
const value = (id) => String(field(id)?.value || "").trim();

function setStatus(message, kind = "") {
  if (!statusNode) return;
  statusNode.textContent = message;
  statusNode.className = `form-note ${kind}`.trim();
}

function setBusy(busy) {
  if (!submitButton) return;
  submitButton.disabled = busy || !isFirebaseConfigured || !firebaseAppCheck || !FIRESTORE_APP_CHECK_ENFORCED;
  submitButton.textContent = busy ? "Submitting application…" : "Submit application to AEGIS";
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
    source: "apply-for-editorial-board",
    submittedAt: serverTimestamp()
  };

  if (!isHttpsUrl(data.orcidProfile) ||
      !isHttpsUrl(data.googleScholarProfile)) {
    throw new Error("Institutional, ORCID and Google Scholar profile links must use HTTPS.");
  }
  if (recentPublications.length < 3 || recentPublications.length > 5) {
    throw new Error("Enter at least three recent publications. You may provide up to five.");
  }
  if (!/^\\+?[0-9 ().-]{7,24}$/.test(data.mobileNumber)) {
    throw new Error("Enter a valid mobile number including your international country code.");
  }
  if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(data.acknowledgementEmail)) {
    throw new Error("Enter a valid email address for your acknowledgement letter.");
  }
  if (!data.confidentialityConfirmed || !data.accuracyConfirmed ||
      !data.availabilityConfirmed || !data.privacyAcknowledged) {
    throw new Error("Please confirm all required declarations before submitting.");
  }
  return data;
}

if (form && submitButton) {
  if (!isFirebaseConfigured) {
    setStatus("The AEGIS application database is not configured. Please contact the editorial office.", "error");
    submitButton.disabled = true;
  } else if (!firebaseAppCheck) {
    setStatus("Secure submission is being configured. Applications can be submitted after the AEGIS website is registered with reCAPTCHA App Check.", "error");
    submitButton.disabled = true;
  } else if (!FIRESTORE_APP_CHECK_ENFORCED) {
    setStatus("Security verification is registered but not yet enforced. AEGIS will enable applications after Firestore App Check enforcement is confirmed.", "error");
    submitButton.disabled = true;
  } else {
    setStatus("Your application will be stored in the AEGIS Firebase database. Only authorised editorial administrators can read submitted applications.");
    setBusy(false);
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;

    if (value("app-website")) {
      setStatus("Thank you. Your application could not be processed. Please contact the editorial office if you need assistance.", "error");
      return;
    }

    if (!isFirebaseConfigured || !firebaseAppCheck || !FIRESTORE_APP_CHECK_ENFORCED) {
      setStatus("Secure Firebase submission is not active yet. No application has been sent or stored. Please contact service@siteracademynorge.no.", "error");
      return;
    }

    setBusy(true);
    setStatus("Verifying the request and submitting your application…");
    try {
      await getToken(firebaseAppCheck, false);
      const application = collectApplication();
      const result = await addDoc(collection(firestore, "editorialApplications"), application);
      form.reset();
      setStatus(
        `Your application has been received and stored by AEGIS. Your reference number is ${result.id}. The acknowledgement letter is addressed to ${application.acknowledgementEmail}. Automatic email delivery will begin once the AEGIS email function is deployed.`,
        "success"
      );
    } catch (error) {
      const code = String(error?.code || "");
      if (code.includes("permission-denied") || code.includes("app-check")) {
        setStatus("The secure submission check could not be completed. Please retry later or contact service@siteracademynorge.no. No application was confirmed.", "error");
      } else if (code.includes("unavailable") || code.includes("network")) {
        setStatus("The Firebase service is temporarily unavailable. Please retry later. No application was confirmed.", "error");
      } else {
        setStatus(error?.message || "Your application could not be submitted. Please contact the AEGIS editorial office.", "error");
      }
    } finally {
      setBusy(false);
    }
  });
}
