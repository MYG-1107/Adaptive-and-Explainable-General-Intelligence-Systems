import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

async function getAdmin(request: Request) {
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) throw new Error("Authentication required.");
  const callerClient = createClient(url, anon, { global: { headers: { Authorization: authorization } } });
  const { data: userData, error: userError } = await callerClient.auth.getUser();
  if (userError || !userData.user) throw new Error("Invalid session.");
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: profile, error } = await admin.from("profiles").select("role").eq("id", userData.user.id).single();
  if (error || profile?.role !== "admin") throw new Error("Administrator access required.");
  return { admin, userId: userData.user.id };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  try {
    const { admin, userId } = await getAdmin(request);
    const body = await request.json();
    const action = String(body.action || "");

    if (action === "approve_editorial" || action === "reject_editorial") {
      const profileId = String(body.profileId || "");
      if (!profileId) return reply({ error: "profileId is required." }, 400);
      const { data: applicant, error: applicantError } = await admin.from("profiles")
        .select("id,role,approval_status").eq("id", profileId).single();
      if (applicantError || applicant.role !== "editorial_applicant" || applicant.approval_status !== "pending_approval") {
        return reply({ error: "This profile is not a pending Editorial Board applicant." }, 409);
      }
      const approved = action === "approve_editorial";
      const { error } = await admin.from("profiles").update({
        role: approved ? "editorial_board" : "editorial_applicant",
        approval_status: approved ? "approved" : "rejected",
        // Approval to serve is not consent to publish personal profile information.
        // Public listing requires a separately recorded, explicit opt-in.
        public_profile: false
      }).eq("id", profileId);
      if (error) return reply({ error: error.message }, 400);
      return reply({ success: true });
    }

    if (action === "assign_reviewers") {
      const manuscriptId = String(body.manuscriptId || "");
      const reviewerIds = Array.isArray(body.reviewerIds) ? body.reviewerIds.map(String) : [];
      if (!manuscriptId || reviewerIds.length < 1 || reviewerIds.length > 2 || new Set(reviewerIds).size !== reviewerIds.length) {
        return reply({ error: "Assign one or two different reviewers." }, 400);
      }
      const { data: reviewers, error: reviewerError } = await admin.from("profiles")
        .select("id,role").in("id", reviewerIds);
      if (reviewerError || reviewers.length !== reviewerIds.length || reviewers.some((item) => item.role !== "reviewer")) {
        return reply({ error: "Each selected account must be a provisioned reviewer." }, 400);
      }
      const { data: manuscript, error: manuscriptError } = await admin.from("manuscripts")
        .select("id,status").eq("id", manuscriptId).single();
      if (manuscriptError || !manuscript) return reply({ error: "Manuscript not found." }, 404);
      if (!["Submitted", "Revisions Required"].includes(manuscript.status)) {
        return reply({ error: "Reviewers can be assigned only to newly submitted manuscripts or manuscripts returned for revision." }, 409);
      }
      const { data: previousAssignment, error: historyError } = await admin.from("reviewer_assignments").select("round_number")
        .eq("manuscript_id", manuscriptId).order("round_number", { ascending: false }).limit(1).maybeSingle();
      if (historyError) return reply({ error: "Reviewer assignment history could not be read. No new assignments were created." }, 500);
      const nextRound = (previousAssignment?.round_number || 0) + 1;
      // Keep earlier rounds intact for the journal's audit trail; each reassignment is a new round.
      const { error: insertError } = await admin.from("reviewer_assignments").insert(
        reviewerIds.map((reviewerId) => ({ manuscript_id: manuscriptId, reviewer_id: reviewerId, assigned_by: userId, round_number: nextRound }))
      );
      if (insertError) return reply({ error: insertError.message }, 400);
      const { error: statusError } = await admin.from("manuscripts").update({ status: "Under Review" }).eq("id", manuscriptId);
      if (statusError) {
        // Best-effort compensation: do not leave a new assignment round active when the status transition failed.
        await admin.from("reviewer_assignments").delete().eq("manuscript_id", manuscriptId).eq("round_number", nextRound);
        return reply({ error: "Reviewer assignment was not completed because the manuscript status could not be updated." }, 500);
      }
      return reply({ success: true });
    }

    if (action === "publish_manuscript") {
      const manuscriptId = String(body.manuscriptId || "");
      const versionId = String(body.versionId || "");
      const issueId = String(body.issueId || "");
      const authorsDisplay = String(body.authorsDisplay || "").trim();
      const landingPath = String(body.landingPath || "").trim();
      if (!manuscriptId || !versionId || !issueId || !authorsDisplay ||
          !/^volumes\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\/$/.test(landingPath)) {
        return reply({ error: "Publication details are incomplete or the landing path is invalid." }, 400);
      }
      const { data: manuscript, error: manuscriptError } = await admin.from("manuscripts")
        .select("id,title,abstract,keywords,status").eq("id", manuscriptId).single();
      if (manuscriptError || !manuscript) return reply({ error: "Manuscript not found." }, 404);
      if (manuscript.status !== "Accepted") return reply({ error: "Only accepted manuscripts can be published." }, 409);
      const { data: version, error: versionError } = await admin.from("manuscript_versions")
        .select("id,storage_path,manuscript_id").eq("id", versionId).eq("manuscript_id", manuscriptId).single();
      if (versionError || !version) return reply({ error: "Selected manuscript PDF version was not found." }, 404);
      const { data: issue, error: issueError } = await admin.from("issues")
        .select("id,issue_number,volume_id").eq("id", issueId).single();
      if (issueError || !issue) return reply({ error: "Publication issue was not found." }, 404);
      const { data: volume, error: volumeError } = await admin.from("volumes")
        .select("volume_number").eq("id", issue.volume_id).single();
      if (volumeError || !volume) return reply({ error: "Publication volume was not found." }, 404);

      const { data: pdf, error: downloadError } = await admin.storage.from("manuscripts").download(version.storage_path);
      if (downloadError || !pdf) return reply({ error: "The private manuscript PDF could not be retrieved." }, 400);
      const fileName = landingPath.replace(/\/$/, "").split("/").pop()!;
      const pdfPath = "volume-" + volume.volume_number + "/issue-" + issue.issue_number + "/" + fileName + ".pdf";
      const { error: uploadError } = await admin.storage.from("published-papers").upload(pdfPath, pdf, {
        contentType: "application/pdf", upsert: true
      });
      if (uploadError) return reply({ error: "The published PDF could not be copied: " + uploadError.message }, 400);

      const { error: articleError } = await admin.from("published_articles").insert({
        manuscript_id: manuscriptId, issue_id: issueId, title: manuscript.title,
        authors_display: authorsDisplay, abstract: manuscript.abstract,
        keywords: manuscript.keywords, landing_path: landingPath, pdf_path: pdfPath,
        first_page: body.firstPage || null, last_page: body.lastPage || null,
        publication_date: new Date().toISOString().slice(0, 10)
      });
      if (articleError) {
        await admin.storage.from("published-papers").remove([pdfPath]);
        return reply({ error: articleError.message }, 400);
      }
      await admin.from("manuscript_versions").update({ is_current: false }).eq("manuscript_id", manuscriptId);
      await admin.from("manuscript_versions").update({ is_current: true }).eq("id", versionId);
      await admin.from("issues").update({ is_published: true, publication_date: new Date().toISOString().slice(0, 10) }).eq("id", issueId);
      await admin.from("volumes").update({ is_published: true, publication_year: new Date().getUTCFullYear() }).eq("id", issue.volume_id);
      const { error: publishedError } = await admin.from("manuscripts").update({ status: "Published" }).eq("id", manuscriptId);
      if (publishedError) return reply({ error: "Article record was created but manuscript status update failed." }, 500);
      return reply({ success: true, pdfPath, landingPath });
    }

    return reply({ error: "Unknown administrative action." }, 400);
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : "Unexpected server error." }, 500);
  }
});
