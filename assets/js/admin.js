import { supabase, SUPABASE_URL } from "./config.js";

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

async function loadManuscripts() {
  const target = document.getElementById("admin-manuscripts");
  const [{ data: manuscripts, error }, { data: reviewers, error: reviewerError }, { data: issues, error: issueError }] = await Promise.all([
    supabase.from("manuscripts").select("id,title,status,submitted_at,keywords").order("submitted_at", { ascending: false }),
    supabase.from("profiles").select("id,full_name,email,expertise_keywords,approval_status").eq("role", "reviewer").eq("approval_status", "approved").order("full_name"),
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
    const { data: conflicts, error: conflictsError } = await supabase.from("reviewer_conflicts")
      .select("reviewer_id,round_number,reason,declared_at,profiles(full_name,email)")
      .eq("manuscript_id", paper.id).order("declared_at", { ascending: false });
    if (conflictsError) throw conflictsError;
    if (conflicts?.length) {
      const conflictPanel = node("div", "notice");
      conflictPanel.append(node("strong", "", "Reviewer conflict declarations"));
      conflicts.forEach((conflict) => {
        conflictPanel.append(node("p", "", `${conflict.profiles?.full_name || conflict.profiles?.email || conflict.reviewer_id} · Round ${conflict.round_number}: ${conflict.reason}`));
      });
      card.append(conflictPanel);
    }
    supabase.from("manuscript_private_details").select("author_id,coauthors,author_affiliation,author_orcid").eq("manuscript_id", paper.id).single()
      .then(({data}) => { if (data) privateInfo.textContent = `Author profile: ${data.author_id} · ${data.author_affiliation || "Affiliation not provided"}`; });

    const { data: latestAssignment, error: latestAssignmentError } = await supabase.from("reviewer_assignments")
      .select("round_number").eq("manuscript_id", paper.id)
      .order("round_number", { ascending: false }).limit(1).maybeSingle();
    if (latestAssignmentError) throw latestAssignmentError;
    const activeConflict = (conflicts || []).some((item) => item.round_number === latestAssignment?.round_number);

    if (["Submitted", "Revisions Required"].includes(paper.status) || (paper.status === "Under Review" && activeConflict)) {
    const assignmentForm = node("form", "form-stack");
    const select = node("select");
    select.name = "reviewer_id"; select.required = true; select.id = `reviewer-primary-${paper.id}`;
    select.append(new Option("Select first independent reviewer", ""));
    reviewers.filter((reviewer) => !(conflicts || []).some((item) => item.reviewer_id === reviewer.id))
      .forEach((reviewer) => select.append(new Option(`${reviewer.full_name} — ${reviewer.expertise_keywords || reviewer.email}`, reviewer.id)));
    const second = node("select"); second.name = "reviewer_id_2"; second.id = `reviewer-secondary-${paper.id}`; second.required = true;
    second.append(new Option("Select second independent reviewer", ""));
    reviewers.filter((reviewer) => !(conflicts || []).some((item) => item.reviewer_id === reviewer.id))
      .forEach((reviewer) => second.append(new Option(`${reviewer.full_name} — ${reviewer.expertise_keywords || reviewer.email}`, reviewer.id)));
    const assign = node("button", "button button-secondary button-small", activeConflict ? "Replace reviewers and open new round" : "Assign two reviewers");
    assign.type = "submit";
    assignmentForm.append(
      labeledField("Primary reviewer", select, "Choose an approved reviewer with relevant expertise."),
      labeledField("Second independent reviewer (required)", second, "Choose a different reviewer. Both reviewers must be conflict-free."),
      assign
    );
    assignmentForm.addEventListener("submit", async (event) => {
      event.preventDefault(); assign.disabled = true;
      try {
        const ids = [select.value, second.value];
        if (ids.some((id) => !id) || new Set(ids).size !== 2) throw new Error("Select exactly two different reviewers.");
        await callFunction("admin-manage", { action: "assign_reviewers", manuscriptId: paper.id, reviewerIds: ids });
        status("portal-message", activeConflict ? "Conflict declared. A new review round with two conflict-free reviewers has been opened." : "Two independent reviewers assigned. Review round opened.", "success");
        await loadManuscripts();
      } catch (err) { status("portal-message", err.message, "error"); }
      finally { assign.disabled = false; }
    });
    card.append(assignmentForm);
    }

    if (paper.status === "Under Review" && !activeConflict) {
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
        if (result?.emailQueued) {
          try {
            const delivery = await callFunction("process-notification-queue", {});
            if ((delivery?.sent || 0) > 0) {
              status("portal-message", "Editorial decision saved and notification email delivered.", "success");
            } else {
              status("portal-message", "Editorial decision saved. Notification is safely queued for retry; check the notification queue for delivery status.", "success");
            }
          } catch {
            status("portal-message", "Editorial decision saved. Notification remains queued and will be retried by the scheduled queue processor.", "success");
          }
        } else {
          status("portal-message", "Editorial decision saved, but the notification queue could not confirm a job. Contact the system administrator.", "error");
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
        labeledField("Article landing-page path", landing, "Deploy this page through GitHub Pages first. It must include data-aegis-manuscript-id, the canonical URL, the exact manuscript title and the computed public PDF URL. See the article publication instructions in README.md."),
        publish
      );
      publishForm.addEventListener("submit", async (event) => {
        event.preventDefault(); publish.disabled = true;
        try {
          const { data: versions, error: versionError } = await supabase.from("manuscript_versions").select("id").eq("manuscript_id",paper.id).order("version_number",{ascending:false}).limit(1);
          if (versionError) throw versionError;
          if (!versions?.[0]) throw new Error("No uploaded manuscript PDF was found.");
          const [firstPage,lastPage] = pages.value.split(/[–-]/).map((s)=>s.trim());
          await callFunction("admin-manage", {
            action:"publish_manuscript", manuscriptId:paper.id, versionId:versions[0].id,
            issueId:issueSelect.value, authorsDisplay:authors.value, firstPage:firstPage || null,
            lastPage:lastPage || firstPage || null, landingPath:landing.value.trim()
          });
          status("portal-message", "The PDF and publication record are now published at an immutable URL. The landing page remains hidden from visitors and search indexing until you run scripts/create-article-page.py --activate with the same approved manifest and deploy that final activation PR.", "success");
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
        if (result?.emailQueued) {
          try {
            const delivery = await callFunction("process-notification-queue", {});
            if ((delivery?.sent || 0) > 0) {
              status("portal-message", "Editorial decision saved and notification email delivered.", "success");
            } else {
              status("portal-message", "Editorial decision saved. Notification is safely queued for retry; check the notification queue for delivery status.", "success");
            }
          } catch {
            status("portal-message", "Editorial decision saved. Notification remains queued and will be retried by the scheduled queue processor.", "success");
          }
        } else {
          status("portal-message", "Editorial decision saved, but the notification queue could not confirm a job. Contact the system administrator.", "error");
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
        labeledField(Article landing-page path, landing, "Deploy this page through GitHub Pages first. It must include data-aegis-manuscript-id, the canonical URL, the exact manuscript title and the computed public PDF URL. See the article publication instructions in README.md."),
        publish
      );
      publishForm.addEventListener("submit", async (event) => {
        event.preventDefault(); publish.disabled = true;
        try {
          const { data: versions, error: versionError } = await supabase.from("manuscript_versions").select("id").eq("manuscript_id",paper.id).order("version_number",{ascending:false}).limit(1);
          if (versionError) throw versionError;
          if (!versions?.[0]) throw new Error("No uploaded manuscript PDF was found.");
          const [firstPage,lastPage] = pages.value.split(/[–-]/).map((s)=>s.trim());
          await callFunction("admin-manage", {
            action:"publish_manuscript", manuscriptId:paper.id, versionId:versions[0].id,
            issueId:issueSelect.value, authorsDisplay:authors.value, firstPage:firstPage || null,
            lastPage:lastPage || firstPage || null, landingPath:landing.value.trim()
          });
          status("portal-message", "Article published transactionally. The deployed static landing page was verified and the PDF was stored at an immutable public path.", "success");
          await loadManuscripts();
        } catch (err) { status("portal-message", err.message, "error"); }
        finally { publish.disabled = false; }
      });
      card.append(publishForm);
    }
    target.append(card);
  });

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
