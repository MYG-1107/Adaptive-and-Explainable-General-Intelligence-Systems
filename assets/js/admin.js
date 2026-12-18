import { supabase } from "./config.js";

const node = (tag, className, text) => {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = text;
  return item;
};
const labeledField = (labelText, control, helpText = "") => {
  if (!control.id) control.id = `admin-field-${Math.random().toString(36).slice(2,9)}`;
  const wrapper = node("div", "field");
  const label = node("label", "", labelText);
  label.htmlFor = control.id;
  wrapper.append(label, control);
  if (helpText) wrapper.append(node("span", "field-help", helpText));
  return wrapper;
};
const status = (id, text, kind = "") => {
  const target = document.getElementById(id);
  if (target) { target.textContent = text; target.className = `status-message ${kind}`.trim(); }
};
async function callFunction(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) throw error;
  if (data?.error) throw new Error(data.error);
  return data;
}

async function renderCurrentRoundReviews(paper) {
  const panel = node("section", "editorial-review-reports");
  const heading = node("h4", "", "Current-round reviewer reports");
  panel.append(heading);
  try {
    const { data: assignments, error: assignmentError } = await supabase.from("reviewer_assignments")
      .select("reviewer_id,round_number,assigned_at,due_at")
      .eq("manuscript_id", paper.id)
      .order("round_number", { ascending: false });
    if (assignmentError) throw assignmentError;
    const currentRound = Math.max(0, ...(assignments || []).map((item) => item.round_number));
    if (!currentRound) {
      panel.append(node("p", "muted", "No reviewer round has been assigned."));
      return panel;
    }
    const currentAssignments = (assignments || []).filter((item) => item.round_number === currentRound);
    const reviewerIds = currentAssignments.map((item) => item.reviewer_id);
    const [{ data: profiles, error: profileError }, { data: reports, error: reportError }] = await Promise.all([
      supabase.from("profiles").select("id,full_name").in("id", reviewerIds),
      supabase.from("reviews")
        .select("reviewer_id,round_number,recommendation,confidential_comments,author_comments,score_originality,score_methodology,score_clarity,score_significance,submitted_at")
        .eq("manuscript_id", paper.id).eq("round_number", currentRound)
    ]);
    if (profileError) throw profileError;
    if (reportError) throw reportError;
    const nameById = new Map((profiles || []).map((profile) => [profile.id, profile.full_name || "Assigned reviewer"]));
    const reportByReviewer = new Map((reports || []).map((report) => [report.reviewer_id, report]));
    const received = currentAssignments.filter((assignment) => reportByReviewer.has(assignment.reviewer_id)).length;
    panel.append(node("p", "editorial-review-progress", `Review round ${currentRound} · ${received} of ${currentAssignments.length} reports submitted`));
    currentAssignments.forEach((assignment, index) => {
      const reviewerName = nameById.get(assignment.reviewer_id) || `Reviewer ${index + 1}`;
      const report = reportByReviewer.get(assignment.reviewer_id);
      const item = node("article", "editorial-review-report");
      const title = node("h5", "", reviewerName);
      item.append(title);
      if (!report) {
        item.append(node("p", "editorial-review-pending", "Awaiting review submission."));
        if (assignment.due_at) item.append(node("p", "muted", `Due ${new Date(assignment.due_at).toLocaleDateString()}`));
        panel.append(item);
        return;
      }
      item.append(node("p", "editorial-review-recommendation", `Recommendation: ${report.recommendation}`));
      item.append(node("p", "muted", `Submitted ${new Date(report.submitted_at).toLocaleString()}`));
      const scores = [
        ["Originality", report.score_originality],
        ["Methodology", report.score_methodology],
        ["Clarity", report.score_clarity],
        ["Significance", report.score_significance]
      ].filter(([, score]) => score !== null && score !== undefined);
      if (scores.length) item.append(node("p", "editorial-review-scores", `Scores · ${scores.map(([label, score]) => `${label}: ${score}/5`).join(" · ")}`));
      const confidential = node("div", "editorial-review-comment editorial-review-confidential");
      confidential.append(node("h6", "", "Confidential comments to the editor"));
      confidential.append(node("p", "", report.confidential_comments || "No confidential comments supplied."));
      item.append(confidential);
      const author = node("div", "editorial-review-comment");
      author.append(node("h6", "", "Constructive comments to the author"));
      author.append(node("p", "", report.author_comments || "No author-facing comments supplied."));
      item.append(author);
      panel.append(item);
    });
  } catch (error) {
    panel.append(node("p", "status-message error", error.message || "Current-round reviewer reports could not be loaded."));
  }
  return panel;
}

async function loadManuscripts() {
  const target = document.getElementById("admin-manuscripts");
  const [{ data: manuscripts, error }, { data: reviewers, error: reviewerError }, { data: issues, error: issueError }] = await Promise.all([
    supabase.from("manuscripts").select("id,title,status,submitted_at,keywords").order("submitted_at", { ascending: false }),
    supabase.from("profiles").select("id,full_name,email,expertise_keywords").eq("role", "reviewer").eq("approval_status", "approved").order("full_name"),
    supabase.from("issues").select("id,issue_number,issue_title,volume_id,volumes(volume_number,volume_title)").order("issue_number")
  ]);
  if (error) throw error;
  if (reviewerError) throw reviewerError;
  if (issueError) throw issueError;
  target.replaceChildren();
  if (!manuscripts?.length) target.append(node("p", "muted", "There are no manuscripts yet."));
  for (const paper of (manuscripts || [])) {
    const card = node("article", "data-card");
    card.append(node("h3", "", paper.title));
    card.append(node("p", "", `Status: ${paper.status} · Submitted: ${new Date(paper.submitted_at).toLocaleDateString()}`));
    const privateInfo = document.createElement("p");
    privateInfo.className = "subtle";
    card.append(privateInfo);
    supabase.from("manuscript_private_details")
      .select("author_id,coauthors,author_affiliation,author_orcid,funding_statement,competing_interests,ethics_statement,data_availability,ai_use_statement,author_contributions")
      .eq("manuscript_id", paper.id).single()
      .then(({data, error: privateError}) => {
        if (privateError) {
          privateInfo.textContent = "Private author details could not be loaded.";
          return;
        }
        if (!data) return;
        privateInfo.textContent = `Author profile: ${data.author_id} · ${data.author_affiliation || "Affiliation not provided"}`;
        const disclosureBox = node("details", "editorial-disclosures");
        disclosureBox.append(node("summary", "", "View confidential author declarations"));
        const items = [
          ["Funding and support", data.funding_statement],
          ["Competing interests", data.competing_interests],
          ["Research ethics and consent", data.ethics_statement],
          ["Data and code availability", data.data_availability],
          ["Generative AI use", data.ai_use_statement],
          ["Author contributions", data.author_contributions]
        ];
        items.forEach(([label, value]) => {
          const section = node("section", "editorial-disclosure-item");
          section.append(node("h4", "", label));
          section.append(node("p", "", value || "Not supplied"));
          disclosureBox.append(section);
        });
        card.append(disclosureBox);
      });

    if (["Submitted", "Revisions Required"].includes(paper.status)) {
    const assignmentForm = node("form", "form-stack");
    const select = node("select");
    select.name = "reviewer_id"; select.required = true; select.id = `reviewer-primary-${paper.id}`;
    select.append(new Option("Select reviewer", ""));
    reviewers.forEach((reviewer) => select.append(new Option(`${reviewer.full_name} — ${reviewer.expertise_keywords || reviewer.email}`, reviewer.id)));
    const second = node("select"); second.name = "reviewer_id_2"; second.id = `reviewer-secondary-${paper.id}`;
    second.required = true;
    second.append(new Option("Select second reviewer", ""));
    reviewers.forEach((reviewer) => second.append(new Option(`${reviewer.full_name} — ${reviewer.expertise_keywords || reviewer.email}`, reviewer.id)));
    const assign = node("button", "button button-secondary button-small", "Assign reviewer(s)");
    assign.type = "submit";
    assignmentForm.append(
      labeledField("Primary reviewer", select, "Choose the reviewer whose expertise best matches this manuscript."),
      labeledField("Second reviewer (required)", second, "The journal requires two independent reviewers for each research article."),
      assign
    );
    assignmentForm.addEventListener("submit", async (event) => {
      event.preventDefault(); assign.disabled = true;
      try {
        const ids = [select.value,second.value].filter(Boolean);
        if (ids.length !== 2 || new Set(ids).size !== 2) throw new Error("Select exactly two different independent reviewers.");
        await callFunction("admin-manage", { action: "assign_reviewers", manuscriptId: paper.id, reviewerIds: ids });
        status("portal-message", "Two independent reviewers assigned. The new review round is now active.", "success");
      } catch (err) { status("portal-message", err.message, "error"); }
      finally { assign.disabled = false; }
    });
    card.append(assignmentForm);
    }

    if (paper.status === "Under Review") {
    card.append(await renderCurrentRoundReviews(paper));
    const decisionForm = node("form", "form-stack");
    const decision = node("select"); decision.required = true;
    decision.append(new Option("Select final editorial decision", ""));
    ["Accepted","Revisions Required","Rejected"].forEach((value) => decision.append(new Option(value,value)));
    decision.required = true; decision.id = `decision-${paper.id}`;
    const authorMessage = node("textarea"); authorMessage.id = `decision-message-${paper.id}`; authorMessage.required = true; authorMessage.minLength = 30; authorMessage.maxLength = 10000; authorMessage.placeholder = "Explain the decision and next steps for the author.";
    const internalNotes = node("textarea"); internalNotes.id = `decision-notes-${paper.id}`; internalNotes.maxLength = 10000; internalNotes.placeholder = "Confidential internal notes (not sent to the author).";
    const sendDecision = node("button", "button button-primary button-small", "Save decision and notify author"); sendDecision.type = "submit";
    decisionForm.append(
      labeledField("Final editorial decision", decision),
      labeledField("Message to the author", authorMessage, "Minimum 30 characters. This message is included in the decision notification."),
      labeledField("Confidential editorial notes (optional)", internalNotes, "Visible to authorised editors only; not included in the author message."),
      sendDecision
    );
    decisionForm.addEventListener("submit", async (event) => {
      event.preventDefault(); sendDecision.disabled = true;
      try {
        const result = await callFunction("editorial-decision", {
          manuscriptId: paper.id,
          decision: decision.value,
          authorMessage: authorMessage.value,
          internalNotes: internalNotes.value
        });
        if (result?.emailSent) {
          status("portal-message", "Editorial decision saved and notification email sent.", "success");
        } else {
          const reason = result?.emailWarning ? ` Details: ${result.emailWarning}` : "";
          status("portal-message", `Editorial decision saved, but email delivery was not confirmed. The author can still view the decision in the portal.${reason}`, "error");
        }
        await loadManuscripts();
      } catch (err) { status("portal-message", err.message, "error"); }
      finally { sendDecision.disabled = false; }
    });
    card.append(decisionForm);
    }

    if (paper.status === "Accepted") {
      const publishForm = node("form", "form-stack");
      const issueSelect = node("select"); issueSelect.required = true; issueSelect.append(new Option("Select volume / issue", ""));
      (issues || []).forEach((issue) => issueSelect.append(new Option(`Vol. ${issue.volumes?.volume_number || "?"} · Issue ${issue.issue_number} — ${issue.issue_title || ""}`, issue.id)));
      issueSelect.id = `publication-issue-${paper.id}`;
      const authors = node("input"); authors.id = `publication-authors-${paper.id}`; authors.required = true; authors.maxLength = 1000; authors.placeholder = "Author names as they should appear in the published article";
      const pages = node("input"); pages.id = `publication-pages-${paper.id}`; pages.inputMode = "numeric"; pages.pattern = "\\d+(?:[–-]\\d+)?"; pages.title = "Enter a page number or range, for example 1 or 1–14."; pages.maxLength = 20; pages.placeholder = "Page range, e.g. 1–14";
      const landing = node("input"); landing.id = `publication-path-${paper.id}`; landing.required = true; landing.pattern = "volumes/[A-Za-z0-9/_-]+/?"; landing.title = "Use a relative article path under volumes/, without a domain or file extension."; landing.placeholder = "volumes/v1i1/article-slug/";
      const publish = node("button", "button button-primary button-small", "Publish accepted manuscript"); publish.type = "submit";
      publishForm.append(
        labeledField("Volume / issue", issueSelect),
        labeledField("Published author names", authors),
        labeledField("Page range (optional)", pages, "Use a page number or range, for example 1–14."),
        labeledField("Article landing-page path", landing, "Enter a clean relative path under volumes/. Do not include the website domain."),
        publish
      );
      publishForm.addEventListener("submit", async (event) => {
        event.preventDefault(); publish.disabled = true;
        try {
          const { data: versions, error: versionError } = await supabase.from("manuscript_versions").select("id").eq("manuscript_id",paper.id).eq("is_current",true).limit(1);
          if (versionError) throw versionError;
          if (!versions?.[0]) throw new Error("No uploaded manuscript PDF was found.");
          const [firstPage,lastPage] = pages.value.split(/[–-]/).map((s)=>s.trim());
          await callFunction("admin-manage", {
            action:"publish_manuscript", manuscriptId:paper.id, versionId:versions[0].id,
            issueId:issueSelect.value, authorsDisplay:authors.value, firstPage:firstPage || null,
            lastPage:lastPage || firstPage || null, landingPath:landing.value.trim()
          });
          status("portal-message", "PDF copied to the public bucket and article record published. Add the static article page at the clean directory URL before announcing it.", "success");
          await loadManuscripts();
        } catch (err) { status("portal-message", err.message, "error"); }
        finally { publish.disabled = false; }
      });
      card.append(publishForm);
    }
    target.append(card);
  }

  const setup = node("section","data-card");
  setup.append(node("h3","","Create a volume and issue"));
  const setupForm = node("form","form-stack");
  const vol = node("input"); vol.type="number"; vol.min="1"; vol.placeholder="Volume number"; vol.required=true;
  const volTitle = node("input"); volTitle.placeholder="Volume title (optional)";
  const issueNumber = node("input"); issueNumber.type="number"; issueNumber.min="1"; issueNumber.placeholder="Issue number"; issueNumber.required=true;
  const issueTitle = node("input"); issueTitle.placeholder="Issue title (optional)";
  const date = node("input"); date.type="date";
  const create = node("button","button button-secondary button-small","Create volume / issue"); create.type="submit";
  vol.id = "new-volume-number"; vol.min = "1"; vol.step = "1";
  volTitle.id = "new-volume-title";
  issueNumber.id = "new-issue-number"; issueNumber.min = "1"; issueNumber.step = "1";
  issueTitle.id = "new-issue-title";
  date.id = "new-publication-date";
  setupForm.append(
    labeledField("Volume number", vol),
    labeledField("Volume title (optional)", volTitle),
    labeledField("Issue number", issueNumber),
    labeledField("Issue title (optional)", issueTitle),
    labeledField("Publication date (optional)", date),
    create
  );
  setupForm.addEventListener("submit",async(event)=>{
    event.preventDefault();create.disabled=true;
    try{
      let {data:volume,error:findError}=await supabase.from("volumes").select("id").eq("volume_number",Number(vol.value)).maybeSingle();
      if(findError)throw findError;
      if(!volume){
        const {data,error}=await supabase.from("volumes").insert({volume_number:Number(vol.value),volume_title:volTitle.value||null,publication_year:new Date().getFullYear()}).select("id").single();
        if(error)throw error;volume=data;
      }
      const {error:issueInsertError}=await supabase.from("issues").insert({volume_id:volume.id,issue_number:Number(issueNumber.value),issue_title:issueTitle.value||null,publication_date:date.value||null});
      if(issueInsertError)throw issueInsertError;
      status("portal-message","Volume / issue created. It remains unpublished until an article is published.","success");
      await loadManuscripts();
    }catch(err){status("portal-message",err.message,"error");}
    finally{create.disabled=false;}
  });
  target.prepend(setup);
}

export function initAdminDashboard() {
  document.getElementById("reviewer-create-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.currentTarget.querySelector("button[type=submit]"); button.disabled = true;
    status("admin-reviewer-message","Sending secure reviewer invitation…");
    try {
      await callFunction("admin-create-reviewer", {
        fullName:document.getElementById("reviewer-name").value.trim(),
        email:document.getElementById("reviewer-email").value.trim(),
        expertiseKeywords:document.getElementById("reviewer-expertise").value.trim()
      });
      event.currentTarget.reset();
      status("admin-reviewer-message","Invitation sent through Supabase Auth email. The reviewer must accept the invitation and set their own password.","success");
    } catch (err) { status("admin-reviewer-message",err.message,"error"); }
    finally { button.disabled = false; }
  });
  loadManuscripts().catch((error)=>status("portal-message",error.message||"Admin data could not be loaded.","error"));
}
