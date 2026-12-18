import { supabase } from "./config.js";

const node = (tag, className, text) => {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = text;
  return item;
};

async function renderAssigned(user) {
  const target = document.getElementById("reviewer-assignments");
  const { data: assignments, error } = await supabase.from("reviewer_assignments")
    .select("id,manuscript_id,round_number,assigned_at,due_at,manuscripts(id,title,abstract,keywords,status)")
    .eq("reviewer_id", user.id).order("assigned_at", { ascending: false });
  if (error) throw error;
  target.replaceChildren();
  if (!assignments?.length) {
    target.append(node("p", "muted", "You have no manuscripts assigned at this time."));
    return;
  }
  // Retain earlier rounds for the audit trail without allowing a superseded reviewer to submit late.
  const latestRoundByManuscript = new Map();
  assignments.forEach((item) => {
    latestRoundByManuscript.set(
      item.manuscript_id,
      Math.max(latestRoundByManuscript.get(item.manuscript_id) || 0, item.round_number)
    );
  });
  for (const assignment of assignments) {
    const paper = assignment.manuscripts;
    if (!paper) continue;
    const card = node("article", "data-card");
    card.append(node("h3", "", paper.title));
    card.append(node("p", "", `Status: ${paper.status} · Review round ${assignment.round_number} · Assigned ${new Date(assignment.assigned_at).toLocaleDateString()}`));
    const abstract = node("p", "", paper.abstract);
    card.append(abstract);
    card.append(node("p", "subtle", `Keywords: ${(paper.keywords || []).join(", ")}`));
    const latestRound = latestRoundByManuscript.get(assignment.manuscript_id);
    if (assignment.round_number !== latestRound) {
      card.append(node("p", "notice", `Review round ${assignment.round_number} is closed. This assignment is retained as review history and no further report can be submitted for it.`));
      target.append(card);
      continue;
    }
    const { data: versions, error: versionError } = await supabase.from("manuscript_versions")
      .select("id,version_number,storage_path,created_at")
      .eq("manuscript_id", paper.id).order("version_number", { ascending: false }).limit(1);
    if (versionError) throw versionError;
    if (versions?.[0]) {
      const downloadButton = node("button", "button button-secondary button-small", `Create secure PDF link (v${versions[0].version_number})`);
      downloadButton.type = "button";
      downloadButton.addEventListener("click", async () => {
        downloadButton.disabled = true;
        try {
          const { data, error: signedError } = await supabase.storage.from("manuscripts").createSignedUrl(versions[0].storage_path, 300);
          if (signedError) throw signedError;
          const link = node("a", "text-link", "Open anonymised manuscript PDF");
          link.href = data.signedUrl; link.target = "_blank"; link.rel = "noopener noreferrer";
          downloadButton.replaceWith(link);
        } catch (err) {
          downloadButton.disabled = false;
          downloadButton.textContent = err.message || "Unable to create download link";
        }
      });
      card.append(downloadButton);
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

    const reviewForm = node("form", "form-stack");
    const reviewPrefix = `review-${assignment.id}`;
    reviewForm.innerHTML = `
      <div class="field"><label for="${reviewPrefix}-recommendation">Recommendation</label><select id="${reviewPrefix}-recommendation" name="recommendation" required><option value="">Select a recommendation</option><option>Accept</option><option>Minor Revisions</option><option>Major Revisions</option><option>Reject</option></select></div>
      <div class="field"><label for="${reviewPrefix}-confidential">Confidential comments to the editor</label><textarea id="${reviewPrefix}-confidential" name="confidential_comments" required minlength="30" maxlength="10000" placeholder="Explain the key strengths, limitations and reasons for your recommendation."></textarea><span class="field-help">Provide specific reasoning to support the editorial recommendation.</span></div>
      <div class="field"><label for="${reviewPrefix}-author">Constructive comments to the author</label><textarea id="${reviewPrefix}-author" name="author_comments" required minlength="30" maxlength="10000" placeholder="Provide actionable feedback to help the authors improve the work."></textarea><span class="field-help">Do not include confidential comments intended only for the editor in this field.</span></div>
      <div class="field"><label for="${reviewPrefix}-originality">Originality (1–5)</label><select id="${reviewPrefix}-originality" name="score_originality"><option value="">Not scored</option><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select></div>
      <div class="field"><label for="${reviewPrefix}-methodology">Methodology (1–5)</label><select id="${reviewPrefix}-methodology" name="score_methodology"><option value="">Not scored</option><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select></div>
      <div class="field"><label for="${reviewPrefix}-clarity">Clarity (1–5)</label><select id="${reviewPrefix}-clarity" name="score_clarity"><option value="">Not scored</option><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select></div>
      <div class="field"><label for="${reviewPrefix}-significance">Significance (1–5)</label><select id="${reviewPrefix}-significance" name="score_significance"><option value="">Not scored</option><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select></div>
      <div class="field field-check"><label class="field-check"><input id="${reviewPrefix}-conflict" name="conflict_free_confirmed" type="checkbox" value="yes" required><span>I have considered actual, potential and perceived conflicts of interest and confirm that I can provide an impartial review. If I have a conflict, I will not submit this review and will contact the editor.</span></label></div>
      <button class="button button-primary" type="submit">Submit peer review</button>`;
    reviewForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = reviewForm.querySelector("button[type=submit]");
      button.disabled = true;
      const values = new FormData(reviewForm);
      const rating = (key) => values.get(key) ? Number(values.get(key)) : null;
      try {
        const { error: submitError } = await supabase.from("reviews").insert({
          manuscript_id: paper.id, reviewer_id: user.id, round_number: assignment.round_number,
          recommendation: values.get("recommendation"),
          conflict_free_confirmed: values.get("conflict_free_confirmed") === "yes",
          confidential_comments: values.get("confidential_comments"),
          author_comments: values.get("author_comments"),
          score_originality: rating("score_originality"),
          score_methodology: rating("score_methodology"),
          score_clarity: rating("score_clarity"),
          score_significance: rating("score_significance")
        });
        if (submitError) throw submitError;
        reviewForm.replaceWith(node("p", "notice", "Your review has been submitted securely. Contact the editorial office if a correction is required."));
      } catch (err) {
        button.disabled = false;
        const notice = node("p", "status-message error", err.message || "Review could not be submitted.");
        reviewForm.append(notice);
      }
    });
    card.append(reviewForm);
    target.append(card);
  }
}

export function initReviewerDashboard({ user }) {
  renderAssigned(user).catch((error) => {
    const target = document.getElementById("reviewer-assignments");
    target.replaceChildren(node("p", "status-message error", error.message || "Could not load assigned manuscripts."));
  });
}
