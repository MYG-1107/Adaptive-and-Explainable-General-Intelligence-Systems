import { supabase } from "./config.js";

const message = (text, kind = "") => {
  const node = document.getElementById("author-message");
  if (node) { node.textContent = text; node.className = `status-message ${kind}`.trim(); }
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
async function uploadVersion({ user, manuscriptId, file, versionNumber }) {
  await validateManuscriptPdf(file);
  const versionId = crypto.randomUUID();
  const path = `${user.id}/${manuscriptId}/${versionId}.pdf`;
  const { error: uploadError } = await supabase.storage.from("manuscripts").upload(path, file, {
    contentType: "application/pdf", upsert: false
  });
  if (uploadError) throw uploadError;
  const { error: rowError } = await supabase.rpc("register_manuscript_version_as_author", {
    p_manuscript_id: manuscriptId,
    p_version_number: versionNumber,
    p_storage_path: path
  });
  if (rowError) {
    await supabase.storage.from("manuscripts").remove([path]);
    throw rowError;
  }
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
  for (const manuscript of submissions) {
    const card = node("article", "data-card");
    card.append(node("h3", "", manuscript.title));
    card.append(node("p", "", `Status: ${manuscript.status} · Submitted ${new Date(manuscript.submitted_at).toLocaleDateString()}`));
    if (manuscript.status === "Revisions Required") {
      const upload = node("input");
      upload.type = "file"; upload.accept = "application/pdf,.pdf"; upload.className = "field";
      upload.setAttribute("aria-label", "Select revised anonymised PDF");
      const button = node("button", "button button-secondary button-small", "Upload revised manuscript");
      button.type = "button";
      button.addEventListener("click", async () => {
        try {
          if (!upload.files?.[0]) throw new Error("Select a revised PDF first.");
          const { data: previous, error: listError } = await supabase.from("manuscript_versions")
            .select("version_number").eq("manuscript_id", manuscript.id).order("version_number", { ascending: false }).limit(1);
          if (listError) throw listError;
          await uploadVersion({ user, manuscriptId: manuscript.id, file: upload.files[0], versionNumber: (previous?.[0]?.version_number || 0) + 1 });
          message("Your revised manuscript has been uploaded.", "success");
          await refreshAuthorData(user);
        } catch (err) { message(err.message || "Revision upload failed.", "error"); }
      });
      const revisionBox = node("div", "form-stack");
      revisionBox.append(upload, button);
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
      message("PDF selected and ready for upload.", "success");
    } catch (error) {
      message(error.message, "error");
      pdfInput.value = "";
    }
  });
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    let createdManuscriptId = null;
    let versionStored = false;
    message("Checking your manuscript file…");
    try {
      // Validate the file before creating a manuscript row.
      const file = document.getElementById("manuscript-pdf").files?.[0];
      await validateManuscriptPdf(file);
      const title = document.getElementById("manuscript-title").value.trim();
      const abstract = document.getElementById("manuscript-abstract").value.trim();
      const rawKeywords = document.getElementById("manuscript-keywords").value.split(",").map((word) => word.trim()).filter(Boolean);
      const keywords = [...new Map(rawKeywords.map((word) => [word.toLocaleLowerCase(), word])).values()];
      if (!title) throw new Error("Enter the manuscript title.");
      if (abstract.length < 80) throw new Error("The abstract must contain at least 80 characters.");
      if (!keywords.length) throw new Error("Enter at least one non-empty keyword, separated by commas.");
      if (keywords.some((word) => word.length > 60)) throw new Error("Each keyword must be 60 characters or fewer.");
      if (keywords.length !== rawKeywords.length) message("Repeated keywords will be saved only once.", "");
      const declarations = {
        funding_statement: document.getElementById("manuscript-funding").value.trim(),
        competing_interests: document.getElementById("manuscript-conflicts").value.trim(),
        ethics_statement: document.getElementById("manuscript-ethics").value.trim(),
        data_availability: document.getElementById("manuscript-data").value.trim(),
        ai_use_statement: document.getElementById("manuscript-ai").value.trim(),
        author_contributions: document.getElementById("manuscript-contributions").value.trim()
      };
      for (const [name, value] of Object.entries(declarations)) {
        if (value.length < 5) throw new Error("Complete each funding, conflict, ethics, data, AI-use and contribution declaration. Use “None” or “Not applicable” where appropriate.");
        if (value.length > 3000) throw new Error("Each editorial declaration must be 3,000 characters or fewer.");
      }
      const { data: manuscriptId, error: createError } = await supabase.rpc("submit_manuscript", {
        p_title: title,
        p_abstract: abstract,
        p_keywords: keywords,
        p_coauthors: document.getElementById("manuscript-coauthors").value.trim(),
        p_author_orcid: document.getElementById("manuscript-orcid").value.trim(),
        p_author_affiliation: profile?.affiliation || "",
        p_declarations: declarations
      });
      if (createError) throw createError;
      createdManuscriptId = manuscriptId;
      await uploadVersion({ user, manuscriptId, file, versionNumber: 1 });
      versionStored = true;
      form.reset();
      message("Submission received. Your manuscript is now marked Submitted.", "success");
      try {
        await refreshAuthorData(user);
      } catch (refreshError) {
        message(`Your manuscript was saved (reference ${manuscriptId}), but the dashboard could not refresh. Reload the page to view its status.`, "error");
      }
    } catch (error) {
      if (createdManuscriptId && !versionStored) {
        const { data: cancelled, error: cleanupError } = await supabase.rpc("cancel_unfiled_submission_as_author", {
          p_manuscript_id: createdManuscriptId
        });
        if (cleanupError || !cancelled) {
          message(`The PDF upload did not complete. The incomplete record could not be removed automatically; contact the editorial office with reference ${createdManuscriptId}. ${error.message}`, "error");
        } else {
          message(`The submission was not created because the file could not be saved. You may correct the issue and retry. ${error.message}`, "error");
        }
      } else {
        message(`Submission could not be completed: ${error.message}`, "error");
      }
    } finally { button.disabled = false; }
  });
  refreshAuthorData(user).catch((error) => message(error.message || "Unable to load your submissions.", "error"));
}
