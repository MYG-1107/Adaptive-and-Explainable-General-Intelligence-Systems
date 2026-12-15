import { supabase } from "./config.js";

const node = (tag, className, text) => {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = text;
  return item;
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

async function loadEditorialApplications() {
  const target = document.getElementById("pending-editorial-applications");
  const { data, error } = await supabase.from("profiles")
    .select("id,full_name,email,academic_title,affiliation,country,orcid,research_specialization,created_at")
    .eq("role", "editorial_applicant").eq("approval_status", "pending_approval")
    .order("created_at", { ascending: true });
  if (error) throw error;
  target.replaceChildren();
  if (!data?.length) { target.append(node("p", "muted", "There are no pending editorial applications.")); return; }
  data.forEach((profile) => {
    const card = node("article", "data-card");
    card.append(node("h3", "", profile.full_name));
    card.append(node("p", "", [profile.academic_title,profile.affiliation,profile.country].filter(Boolean).join(" · ")));
    card.append(node("p", "", `Email: ${profile.email}`));
    if (profile.orcid) card.append(node("p", "", `ORCID: ${profile.orcid}`));
    card.append(node("p", "", profile.research_specialization || "No specialization supplied."));
    const actions = node("div", "inline-actions");
    const approve = node("button", "button button-primary button-small", "Approve");
    const reject = node("button", "button button-secondary button-small", "Reject");
    approve.type = reject.type = "button";
    approve.addEventListener("click", async () => {
      approve.disabled = reject.disabled = true;
      try {
        await callFunction("admin-manage", { action: "approve_editorial", profileId: profile.id });
        await loadEditorialApplications();
      } catch (err) { status("portal-message", err.message, "error"); approve.disabled = reject.disabled = false; }
    });
    reject.addEventListener("click", async () => {
      reject.disabled = approve.disabled = true;
      try {
        await callFunction("admin-manage", { action: "reject_editorial", profileId: profile.id });
        await loadEditorialApplications();
      } catch (err) { status("portal-message", err.message, "error"); reject.disabled = approve.disabled = false; }
    });
    actions.append(approve,reject); card.append(actions); target.append(card);
  });
}

async function loadManuscripts() {
  const target = document.getElementById("admin-manuscripts");
  const [{ data: manuscripts, error }, { data: reviewers, error: reviewerError }, { data: issues, error: issueError }] = await Promise.all([
    supabase.from("manuscripts").select("id,title,status,submitted_at,keywords").order("submitted_at", { ascending: false }),
    supabase.from("profiles").select("id,full_name,email,expertise_keywords").eq("role", "reviewer").order("full_name"),
    supabase.from("issues").select("id,issue_number,issue_title,volume_id,volumes(volume_number,volume_title)").order("issue_number")
  ]);
  if (error) throw error;
  if (reviewerError) throw reviewerError;
  if (issueError) throw issueError;
  target.replaceChildren();
  if (!manuscripts?.length) { target.append(node("p", "muted", "There are no manuscripts yet.")); return; }
  manuscripts.forEach((paper) => {
    const card = node("article", "data-card");
    card.append(node("h3", "", paper.title));
    card.append(node("p", "", `Status: ${paper.status} · Submitted: ${new Date(paper.submitted_at).toLocaleDateString()}`));
    const privateInfo = document.createElement("p");
    privateInfo.className = "subtle";
    card.append(privateInfo);
    supabase.from("manuscript_private_details").select("author_id,coauthors,author_affiliation,author_orcid").eq("manuscript_id", paper.id).single()
      .then(({data}) => { if (data) privateInfo.textContent = `Author profile: ${data.author_id} · ${data.author_affiliation || "Affiliation not provided"}`; });

    const assignmentForm = node("form", "form-stack");
    const select = node("select");
    select.name = "reviewer_id"; select.required = true;
    select.append(new Option("Select reviewer", ""));
    reviewers.forEach((reviewer) => select.append(new Option(`${reviewer.full_name} — ${reviewer.expertise_keywords || reviewer.email}`, reviewer.id)));
    const second = node("select"); second.name = "reviewer_id_2";
    second.append(new Option("Optional second reviewer", ""));
    reviewers.forEach((reviewer) => second.append(new Option(`${reviewer.full_name} — ${reviewer.expertise_keywords || reviewer.email}`, reviewer.id)));
    const assign = node("button", "button button-secondary button-small", "Assign reviewer(s)");
    assign.type = "submit";
    assignmentForm.append(node("label", "field-help", "Reviewer assignment"),select,second,assign);
    assignmentForm.addEventListener("submit", async (event) => {
      event.preventDefault(); assign.disabled = true;
      try {
        const ids = [select.value,second.value].filter(Boolean);
        if (!ids.length || new Set(ids).size !== ids.length) throw new Error("Select one or two different reviewers.");
        await callFunction("admin-manage", { action: "assign_reviewers", manuscriptId: paper.id, reviewerIds: ids });
        status("portal-message", "Reviewer assignment saved.", "success");
      } catch (err) { status("portal-message", err.message, "error"); }
      finally { assign.disabled = false; }
    });
    card.append(assignmentForm);

    const decisionForm = node("form", "form-stack");
    const decision = node("select"); decision.required = true;
    decision.append(new Option("Select final editorial decision", ""));
    ["Accepted","Revisions Required","Rejected"].forEach((value) => decision.append(new Option(value,value)));
    const authorMessage = node("textarea"); authorMessage.required = true; authorMessage.placeholder = "Decision letter for the author";
    const internalNotes = node("textarea"); internalNotes.placeholder = "Confidential internal notes (not sent to the author)";
    const sendDecision = node("button", "button button-primary button-small", "Save decision and notify author"); sendDecision.type = "submit";
    decisionForm.append(node("label","field-help","Final editorial decision"),decision,authorMessage,internalNotes,sendDecision);
    decisionForm.addEventListener("submit", async (event) => {
      event.preventDefault(); sendDecision.disabled = true;
      try {
        await callFunction("editorial-decision", { manuscriptId: paper.id, decision: decision.value, authorMessage: authorMessage.value, internalNotes: internalNotes.value });
        status("portal-message", "Editorial decision saved. Email notification was attempted.", "success");
        await loadManuscripts();
      } catch (err) { status("portal-message", err.message, "error"); }
      finally { sendDecision.disabled = false; }
    });
    card.append(decisionForm);

    if (paper.status === "Accepted") {
      const publishForm = node("form", "form-stack");
      const issueSelect = node("select"); issueSelect.required = true; issueSelect.append(new Option("Select volume / issue", ""));
      (issues || []).forEach((issue) => issueSelect.append(new Option(`Vol. ${issue.volumes?.volume_number || "?"} · Issue ${issue.issue_number} — ${issue.issue_title || ""}`, issue.id)));
      const authors = node("input"); authors.required = true; authors.placeholder = "Author names as they should appear in the published article";
      const pages = node("input"); pages.placeholder = "Page range, e.g. 1–14";
      const landing = node("input"); landing.required = true; landing.placeholder = "volumes/v1i1/article-slug.html";
      const publish = node("button", "button button-primary button-small", "Publish accepted manuscript"); publish.type = "submit";
      publishForm.append(node("label","field-help","Publication details"),issueSelect,authors,pages,landing,publish);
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
          status("portal-message", "PDF copied to the public bucket and article record published. Add the static article landing page to the repository before announcing it.", "success");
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
  setupForm.append(vol,volTitle,issueNumber,issueTitle,date,create);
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
  Promise.all([loadEditorialApplications(),loadManuscripts()]).catch((error)=>status("portal-message",error.message||"Admin data could not be loaded.","error"));
}
