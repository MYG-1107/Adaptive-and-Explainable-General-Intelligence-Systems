import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") || "https://aegis.siteracademynorge.no",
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
      if (!manuscriptId || reviewerIds.length !== 2 || new Set(reviewerIds).size !== 2) {
        return reply({ error: "Exactly two different independent reviewers must be assigned." }, 400);
      }
      const { data: roundNumber, error } = await admin.rpc("assign_reviewers_as_admin", {
        p_admin_id: userId,
        p_manuscript_id: manuscriptId,
        p_reviewer_ids: reviewerIds
      });
      if (error) {
        const conflict = /not found|only to submitted|reviewer accounts|reviewers are required/i.test(error.message);
        return reply({ error: error.message }, conflict ? 409 : 400);
      }
      return reply({ success: true, roundNumber });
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
        .select("id,status").eq("id", manuscriptId).single();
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

      const fileName = landingPath.replace(/\/$/, "").split("/").pop()!;
      const pdfPath = "volume-" + volume.volume_number + "/issue-" + issue.issue_number + "/" + fileName + ".pdf";

      const { data: existingArticle, error: existingError } = await admin.from("published_articles")
        .select("id").or("manuscript_id.eq." + manuscriptId + ",landing_path.eq." + landingPath + ",pdf_path.eq." + pdfPath).limit(1);
      if (existingError) return reply({ error: "Existing publication records could not be checked." }, 500);
      if (existingArticle?.length) return reply({ error: "This manuscript or publication path is already registered. Use a new unique article path or inspect the existing record." }, 409);

      const { data: pdf, error: downloadError } = await admin.storage.from("manuscripts").download(version.storage_path);
      if (downloadError || !pdf) return reply({ error: "The private manuscript PDF could not be retrieved." }, 400);

      const { error: uploadError } = await admin.storage.from("published-papers").upload(pdfPath, pdf, {
        contentType: "application/pdf", upsert: false
      });
      if (uploadError) return reply({ error: "The publication PDF path is already in use or the file could not be copied: " + uploadError.message }, 409);

      const { data: articleId, error: finalizeError } = await admin.rpc("finalize_published_article_as_admin", {
        p_admin_id: userId,
        p_manuscript_id: manuscriptId,
        p_version_id: versionId,
        p_issue_id: issueId,
        p_authors_display: authorsDisplay,
        p_landing_path: landingPath,
        p_pdf_path: pdfPath,
        p_first_page: body.firstPage || null,
        p_last_page: body.lastPage || null
      });
      if (finalizeError || !articleId) {
        // This object was created by this request with upsert=false; remove only that
        // newly uploaded object if the transactional metadata step failed.
        await admin.storage.from("published-papers").remove([pdfPath]);
        return reply({ error: finalizeError?.message || "Publication metadata could not be committed." }, 409);
      }
      return reply({ success: true, articleId, pdfPath, landingPath, message: "Publication record and manuscript status were committed together. The clean article landing page must be deployed before the article is announced." });
    }

    return reply({ error: "Unknown administrative action." }, 400);
  } catch (error) {
    console.error("Admin Edge Function operation failed", {
      errorType: error instanceof Error ? error.name : "UnknownError"
    });
    return reply({ error: "The administrative operation could not be completed. Check the server logs." }, 500);
  }
});
