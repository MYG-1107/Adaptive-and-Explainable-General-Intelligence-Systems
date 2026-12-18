import { supabase } from "./config.js";

const node = (tag, className, text) => {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = text;
  return item;
};

async function declareConflict({ assignment, outcome, reason }) {
  const { data, error } = await supabase.rpc("declare_reviewer_conflict", {
    p_manuscript_id: assignment.manuscript_id,
    p_round_number: assignment.round_number,
    p_outcome: outcome,
    p_reason: reason || null
  });
  if (error) throw error;
  return data;
}

function renderConflictDeclaration(assignment, target, refresh) {
  const card = node("article", "data-card");
  card.append(node("h3", "", "Conflict-of-interest declaration required"));
  card.append(node("p", "", "Before the manuscript title, abstract or file is shown, declare whether you have any personal, professional, financial, supervisory, collaborative or other relationship that could affect your impartiality."));
  const form = node("form", "form-stack");
  const reasonField = node("div", "field");
  const reasonLabel = node("label", "", "Describe a conflict (if applicable)");
  const reason = node("textarea");
  reason.id = `review-coi-${assignment.id}`;
  reason.maxLength = 5000;
  reason.minLength = 30;
  reason.placeholder = "Describe the relationship or circumstance that could affect impartiality (minimum 30 characters).";
  reasonLabel.htmlFor = reason.id;
  reasonField.append(reasonLabel, reason, node("span", "field-help", "The explanation is visible only to authorised editors and administrators."));

  const noConflict = node("button", "button button-primary button-small", "I declare no conflict of interest");
  noConflict.type = "button";
  const declareConflictButton = node("button", "button button-secondary button-small", "Declare a conflict");
  declareConflictButton.type = "button";
  const status = node("p", "status-message");
  form.append(reasonField, noConflict, declareConflictButton, status);

  noConflict.addEventListener("click", async () => {
    noConflict.disabled = true;
    declareConflictButton.disabled = true;
    status.textContent = "Recording your declaration…";
    try {
      await declareConflict({ assignment, outcome: "no_conflict" });
      await refresh();
    } catch (error) {
      status.textContent = error.message || "Your declaration could not be recorded.";
      status.className = "status-message error";
      noConflict.disabled = false;
      declareConflictButton.disabled = false;
    }
  });

  declareConflictButton.addEventListener("click", async () => {
    if (reason.value.trim().length < 30) {
      reason.focus();
      status.textContent = "Please describe the conflict in at least 30 characters.";
      status.className = "status-message error";
      return;
    }
    noConflict.disabled = true;
    declareConflictButton.disabled = true;
    status.textContent = "Recording the conflict and withdrawing you from this review…";
    try {
      await declareConflict({ assignment, outcome: "conflict", reason: reason.value.trim() });
      await refresh();
    } catch (error) {
      status.textContent = error.message || "Your declaration could not be recorded.";
      status.className = "status-message error";
      noConflict.disabled = false;
      declareConflictButton.disabled = false;
    }
  });

  card.append(form);
  target.append(card);
}

async function renderAssigned(user) {
  const target = document.getElementById("reviewer-assignments");
  const { data: assignments, error } = await supabase.from("reviewer_assignments")
    .select("id,manuscript_id,round_number,assigned_at,due_at")
    .eq("reviewer_id", user.id)
    .order("assigned_at", { ascending: false });
  if (error) throw error;
  target.replaceChildren();
  if (!assignments?.length) {
    target.append(node("p", "muted", "You have no manuscripts assigned at this time."));
    return;
  }

  for (const assignment of assignments) {
    const cardHost = target;
    const { data: declaration, error: declarationError } = await supabase.from("reviewer_coi_declarations")
      .select("outcome,reason,declared_at")
      .eq("manuscript_id", assignment.manuscript_id)
      .eq("reviewer_id", user.id)
      .eq("round_number", assignment.round_number)
      .maybeSingle();
    if (declarationError) throw declarationError;

    const { data: activeAssignment, error: activeError } = await supabase.rpc("has_assignment", {
      target_id: assignment.manuscript_id
    });
    if (activeError) throw activeError;

    if (declaration?.outcome === "conflict") {
      const closed = node("article", "data-card");
      closed.append(node("h3", "", "Conflict declared — review closed"));
      closed.append(node("p", "notice", "Your conflict declaration was recorded. Access to the manuscript and its files is not available for this review round."));
      target.append(closed);
      continue;
    }

    if (!activeAssignment) {
      const closed = node("article", "data-card");
      closed.append(node("h3", "", "Review assignment closed"));
      closed.append(node("p", "muted", "This assignment is no longer active. The journal has restricted access to superseded review rounds."));
      target.append(closed);
      continue;
    }

    if (!declaration) {
      renderConflictDeclaration(assignment, target, () => renderAssigned(user));
      continue;
    }

    const { data: manuscripts, error: manuscriptError } = await supabase.from("manuscripts")
      .select("id,title,abstract,keywords,status,submitted_at")
      .eq("id", assignment.manuscript_id)
      .single();
    if (manuscriptError || !manuscripts) throw manuscriptError || new Error("Assigned manuscript is not available.");
    const paper = manuscripts;
    if (paper.status !== "Under Review") {
      const closed = node("article", "data-card");
      closed.append(node("h3", "", "Review round is no longer open"));
      closed.append(node("p", "muted", "The manuscript is not accepting a review report in this round."));
      target.append(closed);
      continue;
    }

    const card = node("article", "data-card");
    card.append(node("h3", "", paper.title));
    card.append(node("p", "", `Status: ${paper.status} · Review round ${assignment.round_number} · Assigned ${new Date(assignment.assigned_at).toLocaleDateString()}`));
    card.append(node("p", "subtle", "Conflict-of-interest declaration: no conflict recorded."));
    card.append(node("p", "", paper.abstract));
    card.append(node("p", "subtle", `Keywords: ${(paper.keywords || []).join(", ")}`));

    const { data: versions, error: versionError } = await supabase.from("manuscript_versions")
      .select("id,version_number,storage_path,created_at,is_current,scan_status")
      .eq("manuscript_id", paper.id)
      .eq("is_current", true)
      .eq("scan_status", "clean")
      .order("version_number", { ascending: false })
      .limit(1);
    if (versionError) throw versionError;

    if (versions?.[0]) {
      const downloadButton = node("button", "button button-secondary button-small", `Create secure PDF link (v${versions[0].version_number})`);
      downloadButton.type = "button";
      downloadButton.addEventListener("click", async () => {
        downloadButton.disabled = true;
        try {
          const { data, error: signedError } = await supabase.storage.from("manuscripts")
            .createSignedUrl(versions[0].storage_path, 300);
          if (signedError) throw signedError;
          const link = node("a", "text-link", "Open sanitised manuscript PDF");
          link.href = data.signedUrl;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          downloadButton.replaceWith(link);
        } catch (error) {
          downloadButton.disabled = false;
          downloadButton.textContent = error.message || "Unable to create secure PDF link";
        }
      });
      card.append(downloadButton);
    } else {
      card.append(node("p", "notice", "No scanned-clean current manuscript PDF is available. Contact the editorial office; do not download or review an unverified file."));
    }

    const { data: existingReview, error: existingReviewError } = await supabase.from("reviews")
      .select("id,submitted_at")
      .eq("manuscript_id", paper.id)
      .eq("reviewer_id", user.id)
      .eq("round_number", assignment.round_number)
      .maybeSingle();
    if (existingReviewError) throw existingReviewError;
    if (existingReview) {
      card.append(node("p", "notice", `Your review for round ${assignment.round_number} was submitted on ${new Date(existingReview.submitted_at).toLocaleString()}.`));
      target.append(card);
      continue;
    }

    if (!versions?.[0]) {
      target.append(card);
      continue;
    }

    const reviewForm = node("form", "form-stack");
    const prefix = `review-${assignment.id}`;
    reviewForm.innerHTML = `
      <div class="field"><label for="${prefix}-recommendation">Recommendation</label><select id="${prefix}-recommendation" name="recommendation" required><option value="">Select a recommendation</option><option>Accept</option><option>Minor Revisions</option><option>Major Revisions</option><option>Reject</option></select></div>
      <div class="field"><label for="${prefix}-confidential">Confidential comments to the editor</label><textarea id="${prefix}-confidential" name="confidential_comments" required minlength="30" maxlength="10000" placeholder="Explain the key strengths, limitations and reasons for your recommendation."></textarea><span class="field-help">Provide specific reasoning to support the editorial recommendation.</span></div>
      <div class="field"><label for="${prefix}-author">Constructive comments to the author</label><textarea id="${prefix}-author" name="author_comments" required minlength="30" maxlength="10000" placeholder="Provide actionable feedback to help the authors improve the work."></textarea><span class="field-help">Do not include confidential comments intended only for the editor in this field.</span></div>
      <div class="field"><label for="${prefix}-originality">Originality (1–5)</label><select id="${prefix}-originality" name="score_originality"><option value="">Not scored</option><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select></div>
      <div class="field"><label for="${prefix}-methodology">Methodology (1–5)</label><select id="${prefix}-methodology" name="score_methodology"><option value="">Not scored</option><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select></div>
      <div class="field"><label for="${prefix}-clarity">Clarity (1–5)</label><select id="${prefix}-clarity" name="score_clarity"><option value="">Not scored</option><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select></div>
      <div class="field"><label for="${prefix}-significance">Significance (1–5)</label><select id="${prefix}-significance" name="score_significance"><option value="">Not scored</option><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select></div>
      <button class="button button-primary" type="submit">Submit peer review</button>`;
    reviewForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = reviewForm.querySelector("button[type=submit]");
      button.disabled = true;
      const values = new FormData(reviewForm);
      const rating = (key) => values.get(key) ? Number(values.get(key)) : null;
      try {
        const { error: submitError } = await supabase.from("reviews").insert({
          manuscript_id: paper.id,
          reviewer_id: user.id,
          round_number: assignment.round_number,
          recommendation: values.get("recommendation"),
          confidential_comments: values.get("confidential_comments").trim(),
          author_comments: values.get("author_comments").trim(),
          score_originality: rating("score_originality"),
          score_methodology: rating("score_methodology"),
          score_clarity: rating("score_clarity"),
          score_significance: rating("score_significance")
        });
        if (submitError) throw submitError;
        reviewForm.replaceWith(node("p", "notice", "Your review has been submitted securely."));
      } catch (error) {
        button.disabled = false;
        const notice = node("p", "status-message error", error.message || "Review could not be submitted.");
        reviewForm.append(notice);
      }
    });
    cardHost.append(card);
    card.append(reviewForm);
  }
}

export function initReviewerDashboard({ user }) {
  renderAssigned(user).catch((error) => {
    const target = document.getElementById("reviewer-assignments");
    target.replaceChildren(node("p", "status-message error", error.message || "Could not load assigned manuscripts."));
  });
}
