import { supabase } from "./config.js";

const message = (text, kind = "") => {
  const target = document.getElementById("author-message");
  if (target) { target.textContent = text; target.className = `status-message ${kind}`.trim(); }
};
const node = (tag, className, text) => {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = text;
  return item;
};

async function validateManuscriptPdf(file) {
  if (!file) throw new Error("Choose your anonymised manuscript PDF before submitting.");
  if (!file.name.toLowerCase().endsWith(".pdf") || (file.type && file.type !== "application/pdf")) {
    throw new Error("The manuscript must be a PDF file. Export your document as PDF and try again.");
  }
  if (file.size === 0) throw new Error("The selected PDF is empty. Choose a valid manuscript file.");
  if (file.size > 15 * 1024 * 1024) throw new Error("The PDF is larger than 15 MB. Compress it and try again.");
  const header = new TextDecoder().decode(await file.slice(0, 5).arrayBuffer());
  if (header !== "%PDF-") throw new Error("This file does not have a valid PDF signature. Export the manuscript again and retry.");
}

async function cleanupTemporaryUpload(storagePath) {
  try {
    await supabase.functions.invoke("scan-manuscript", {
      body: { action: "cleanup", storagePath }
    });
  } catch {
    // Keep the original submission error visible. Orphaned uploads are separately monitored.
  }
}

async function uploadAndSanitise({ user, manuscriptId, file }) {
  await validateManuscriptPdf(file);
  const versionId = crypto.randomUUID();
  const storagePath = `${user.id}/${manuscriptId}/${versionId}.pdf`;
  const { error: uploadError } = await supabase.storage.from("manuscripts").upload(storagePath, file, {
    contentType: "application/pdf",
    upsert: false
  });
  if (uploadError) throw uploadError;

  try {
    const { data, error } = await supabase.functions.invoke("scan-manuscript", {
      body: { storagePath }
    });
    if (error) throw error;
    if (data?.error) throw new Error(data.error);
    if (data?.scanStatus !== "clean" || data?.metadataSanitized !== true) {
      throw new Error("The manuscript PDF has not passed malware scanning and metadata sanitisation.");
    }
    return { versionId, storagePath };
  } catch (error) {
    await cleanupTemporaryUpload(storagePath);
    throw error;
  }
}

async function signedVersionLink(version, manuscriptId) {
  const { data, error } = await supabase.storage.from("manuscripts").createSignedUrl(version.storage_path, 300);
  if (error) throw error;
  const link = node("a", "text-link", `Download version ${version.version_number}${version.is_current ? " (current)" : ""}`);
  link.href = data.signedUrl;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.setAttribute("aria-label", `Open private manuscript ${manuscriptId}, version ${version.version_number}`);
  return link;
}

async function refreshAuthorData(user) {
  const submissionsTarget = document.getElementById("author-submissions");
  const feedbackTarget = document.getElementById("author-feedback");
  const { data: submissions, error } = await supabase.from("manuscripts")
    .select("id,title,status,submitted_at,updated_at")
    .order("submitted_at", { ascending: false });
  if (error) throw error;

  submissionsTarget.replaceChildren();
  if (!submissions?.length) submissionsTarget.append(node("p", "muted", "You have not submitted a manuscript yet."));
  for (const manuscript of submissions || []) {
    const card = node("article", "data-card");
    card.append(node("h3", "", manuscript.title));
    card.append(node("p", "", `Status: ${manuscript.status} · Submitted ${new Date(manuscript.submitted_at).toLocaleDateString()}`));

    const [{ data: versions, error: versionsError }, { data: history, error: historyError }] = await Promise.all([
      supabase.from("manuscript_versions")
        .select("id,version_number,storage_path,is_current,scan_status,created_at")
        .eq("manuscript_id", manuscript.id).order("version_number", { ascending: false }),
      supabase.from("manuscript_status_history")
        .select("from_status,to_status,changed_at")
        .eq("manuscript_id", manuscript.id).order("changed_at", { ascending: false }).limit(12)
    ]);
    if (versionsError) throw versionsError;
    if (historyError) throw historyError;

    if (versions?.length) {
      const versionPanel = node("div", "field");
      versionPanel.append(node("strong", "", "Manuscript version history"));
      for (const version of versions) {
        const row = node("div", "inline-actions");
        row.append(node("span", "subtle", `v${version.version_number} · ${new Date(version.created_at).toLocaleString()} · ${version.scan_status}`));
        row.append(await signedVersionLink(version, manuscript.id));
        versionPanel.append(row);
      }
      card.append(versionPanel);
    }

    if (history?.length) {
      const timeline = node("details", "field");
      const summary = node("summary", "", "Submission and editorial status history");
      timeline.append(summary);
      const list = node("ul", "feature-list");
      history.forEach((entry) => {
        list.append(node("li", "", `${entry.from_status || "Created"} → ${entry.to_status} · ${new Date(entry.changed_at).toLocaleString()}`));
      });
      timeline.append(list);
      card.append(timeline);
    }

    if (manuscript.status === "Revisions Required") {
      const revisionBox = node("form", "form-stack");
      const responseField = node("div", "field");
      const responseLabel = node("label", "", "Point-by-point response to reviewers");
      const response = node("textarea");
      response.id = `revision-response-${manuscript.id}`;
      response.required = true;
      response.minLength = 50;
      response.maxLength = 20000;
      response.placeholder = "Explain how each reviewer comment has been addressed. Identify any comment you disagree with and provide a reasoned explanation.";
      responseLabel.htmlFor = response.id;
      responseField.append(responseLabel, response, node("span", "field-help", "At least 50 characters. This response is attached to the new manuscript version for the editor and reviewers."));
      const upload = node("input");
      upload.type = "file";
      upload.accept = "application/pdf,.pdf";
      upload.setAttribute("aria-label", "Select revised anonymised PDF");
      const submit = node("button", "button button-secondary button-small", "Upload revision and response");
      submit.type = "submit";
      revisionBox.append(responseField, upload, submit);
      revisionBox.addEventListener("submit", async (event) => {
        event.preventDefault();
        submit.disabled = true;
        let temporary;
        try {
          const file = upload.files?.[0];
          await validateManuscriptPdf(file);
          if (response.value.trim().length < 50) throw new Error("Provide a point-by-point response of at least 50 characters.");
          temporary = await uploadAndSanitise({ user, manuscriptId: manuscript.id, file });
          const { data, error: registerError } = await supabase.rpc("submit_manuscript_revision", {
            p_author_id: user.id,
            p_manuscript_id: manuscript.id,
            p_version_id: temporary.versionId,
            p_storage_path: temporary.storagePath,
            p_response_text: response.value.trim()
          });
          if (registerError) throw registerError;
          temporary = null;
          message(`Revision v${data} and point-by-point response were registered. The editorial office can now open the next review round.`, "success");
          await refreshAuthorData(user);
        } catch (err) {
          if (temporary?.storagePath) await cleanupTemporaryUpload(temporary.storagePath);
          message(err.message || "Revision upload failed.", "error");
        } finally {
          submit.disabled = false;
        }
      });
      card.append(revisionBox);
    }

    submissionsTarget.append(card);
  }

  feedbackTarget.replaceChildren();
  const [{ data: reviews, error: reviewError }, { data: decisions, error: decisionError }] = await Promise.all([
    supabase.from("author_review_feedback").select("manuscript_id,recommendation,author_comments,submitted_at").order("submitted_at", { ascending: false }),
    supabase.from("author_decisions").select("manuscript_id,decision,author_message,created_at").order("created_at", { ascending: false })
  ]);
  if (reviewError) throw reviewError;
  if (decisionError) throw decisionError;
  const titleById = new Map((submissions || []).map((item) => [item.id, item.title]));
  if (!reviews?.length && !decisions?.length) feedbackTarget.append(node("p", "muted", "No feedback or editorial decision has been released yet."));
  (decisions || []).forEach((decision) => {
    const card = node("article", "data-card");
    card.append(node("h3", "", titleById.get(decision.manuscript_id) || "Editorial decision"));
    card.append(node("p", "", `Decision: ${decision.decision}`));
    card.append(node("p", "", decision.author_message));
    feedbackTarget.append(card);
  });
  (reviews || []).forEach((review) => {
    const card = node("article", "data-card");
    card.append(node("h3", "", `Reviewer recommendation: ${review.recommendation}`));
    card.append(node("p", "", review.author_comments));
    feedbackTarget.append(card);
  });
}

export function initAuthorDashboard({ user, profile }) {
  const form = document.getElementById("manuscript-form");
  const pdfInput = document.getElementById("manuscript-pdf");
  pdfInput?.addEventListener("change", async () => {
    const selected = pdfInput.files?.[0];
    if (!selected) return;
    try {
      await validateManuscriptPdf(selected);
      message("PDF selected. It will be scanned and have document metadata removed before the submission is registered.", "success");
    } catch (error) {
      message(error.message, "error");
      pdfInput.value = "";
    }
  });

  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    let temporary;
    message("Validating and scanning your manuscript PDF…");
    try {
      const file = pdfInput.files?.[0];
      await validateManuscriptPdf(file);
      const title = document.getElementById("manuscript-title").value.trim();
      const abstract = document.getElementById("manuscript-abstract").value.trim();
      const rawKeywords = document.getElementById("manuscript-keywords").value.split(",").map((word) => word.trim()).filter(Boolean);
      const keywords = [...new Map(rawKeywords.map((word) => [word.toLocaleLowerCase(), word])).values()];
      if (title.length < 8 || title.length > 500) throw new Error("The title must contain 8 to 500 characters.");
      if (abstract.length < 80 || abstract.length > 10000) throw new Error("The abstract must contain 80 to 10,000 characters.");
      if (!keywords.length || keywords.length > 20) throw new Error("Provide between 1 and 20 keywords.");
      if (keywords.some((word) => word.length > 60)) throw new Error("Each keyword must be 60 characters or fewer.");

      const manuscriptId = crypto.randomUUID();
      temporary = await uploadAndSanitise({ user, manuscriptId, file });
      const { data, error: submitError } = await supabase.rpc("submit_manuscript_with_version", {
        p_author_id: user.id,
        p_manuscript_id: manuscriptId,
        p_version_id: temporary.versionId,
        p_storage_path: temporary.storagePath,
        p_title: title,
        p_abstract: abstract,
        p_keywords: keywords,
        p_coauthors: document.getElementById("manuscript-coauthors").value.trim(),
        p_author_orcid: document.getElementById("manuscript-orcid").value.trim(),
        p_author_affiliation: profile?.affiliation || ""
      });
      if (submitError) throw submitError;
      if (data !== manuscriptId) throw new Error("The manuscript registration did not return its expected identifier.");
      temporary = null;
      form.reset();
      message("Submission registered. Your PDF passed malware scanning and its document metadata was removed.", "success");
      await refreshAuthorData(user);
    } catch (error) {
      if (temporary?.storagePath) await cleanupTemporaryUpload(temporary.storagePath);
      message(`Submission could not be completed: ${error.message || "Unknown error"}`, "error");
    } finally {
      button.disabled = false;
    }
  });
  refreshAuthorData(user).catch((error) => message(error.message || "Unable to load your submissions.", "error"));
}
