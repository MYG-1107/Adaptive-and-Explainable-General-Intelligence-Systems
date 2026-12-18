import { createClient } from "npm:@supabase/supabase-js@2";
import { corsFor, originAllowed, preflight } from "../_shared/cors.ts";

const json = (request: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsFor(request), "Content-Type": "application/json", "Cache-Control": "no-store" }
  });

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]!));

async function getAdmin(request: Request) {
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) throw new Error("Server environment is incomplete.");
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) throw new Error("Authentication required.");
  const callerClient = createClient(url, anon, { global: { headers: { Authorization: authorization } } });
  const { data: userData, error: userError } = await callerClient.auth.getUser();
  if (userError || !userData.user) throw new Error("Invalid session.");
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: profile, error } = await admin.from("profiles").select("role").eq("id", userData.user.id).single();
  if (error || profile?.role !== "admin") throw new Error("Administrator access required.");
  return { admin, userId: userData.user.id, url };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return preflight(request);
  if (request.method !== "POST") return json(request, { error: "Method not allowed." }, 405);
  if (!originAllowed(request)) return json(request, { error: "Origin not allowed." }, 403);

  try {
    const { admin, userId, url } = await getAdmin(request);
    let body: Record<string, unknown>;
    try { body = await request.json(); } catch { return json(request, { error: "Invalid JSON request." }, 400); }
    const action = String(body.action || "");

    if (action === "approve_editorial" || action === "reject_editorial") {
      const profileId = String(body.profileId || "");
      if (!profileId) return json(request, { error: "profileId is required." }, 400);
      const { data: applicant, error: applicantError } = await admin.from("profiles")
        .select("id,role,approval_status").eq("id", profileId).single();
      if (applicantError || !applicant || applicant.role !== "editorial_applicant" || applicant.approval_status !== "pending_approval") {
        return json(request, { error: "This profile is not a pending Editorial Board applicant." }, 409);
      }
      const approved = action === "approve_editorial";
      const { error } = await admin.from("profiles").update({
        role: approved ? "editorial_board" : "editorial_applicant",
        approval_status: approved ? "approved" : "rejected",
        // Appointment is not consent to publish an editorial profile.
        public_profile: false
      }).eq("id", profileId);
      if (error) return json(request, { error: error.message }, 400);
      const { error: auditError } = await admin.from("admin_audit_log").insert({
        actor_id: userId,
        action,
        target_table: "profiles",
        target_id: profileId,
        details: { approval_status: approved ? "approved" : "rejected", public_profile: false }
      });
      if (auditError) return json(request, { error: "Profile updated, but the required administrator audit record failed. Contact the system administrator." }, 500);
      return json(request, { success: true, publicProfile: false });
    }

    if (action === "assign_reviewers") {
      const manuscriptId = String(body.manuscriptId || "");
      const reviewerIds = Array.isArray(body.reviewerIds) ? body.reviewerIds.map(String) : [];
      if (!manuscriptId || reviewerIds.length !== 2 || new Set(reviewerIds).size !== 2) {
        return json(request, { error: "Exactly two different independent reviewers must be selected." }, 400);
      }
      const { data: roundNumber, error } = await admin.rpc("assign_reviewers_atomic", {
        p_admin_id: userId,
        p_manuscript_id: manuscriptId,
        p_reviewer_ids: reviewerIds
      });
      if (error) return json(request, { error: error.message }, 409);
      return json(request, { success: true, roundNumber, assignedReviewerCount: 2 });
    }

    if (action === "publish_manuscript") {
      const manuscriptId = String(body.manuscriptId || "");
      const versionId = String(body.versionId || "");
      const issueId = String(body.issueId || "");
      const authorsDisplay = String(body.authorsDisplay || "").trim();
      const landingPath = String(body.landingPath || "").trim();
      const pageRange = (value: unknown) => value == null || value === "" ? null : String(value).trim();
      const firstPage = pageRange(body.firstPage);
      const lastPage = pageRange(body.lastPage);

      if (!manuscriptId || !versionId || !issueId || !authorsDisplay ||
          !/^volumes\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\/$/.test(landingPath)) {
        return json(request, { error: "Publication details are incomplete or the landing path is invalid." }, 400);
      }
      if ((firstPage && !/^\d{1,6}$/.test(firstPage)) || (lastPage && !/^\d{1,6}$/.test(lastPage))) {
        return json(request, { error: "Page numbers must be positive integers." }, 400);
      }
      if (firstPage && lastPage && Number(lastPage) < Number(firstPage)) {
        return json(request, { error: "The last page cannot be before the first page." }, 400);
      }

      const { data: manuscript, error: manuscriptError } = await admin.from("manuscripts")
        .select("id,title,abstract,keywords,status").eq("id", manuscriptId).single();
      if (manuscriptError || !manuscript) return json(request, { error: "Manuscript not found." }, 404);
      if (manuscript.status !== "Accepted") return json(request, { error: "Only accepted manuscripts can be published." }, 409);

      const { data: version, error: versionError } = await admin.from("manuscript_versions")
        .select("id,storage_path,manuscript_id,is_current,scan_status")
        .eq("id", versionId).eq("manuscript_id", manuscriptId).single();
      if (versionError || !version) return json(request, { error: "Selected manuscript PDF version was not found." }, 404);
      if (!version.is_current || version.scan_status !== "clean") {
        return json(request, { error: "Only the current PDF version with a successful malware scan and metadata sanitisation can be published." }, 409);
      }

      const { data: issue, error: issueError } = await admin.from("issues")
        .select("id,issue_number,volume_id,volumes(volume_number)").eq("id", issueId).single();
      if (issueError || !issue) return json(request, { error: "Publication issue was not found." }, 404);
      const volumeNumber = issue.volumes?.volume_number;
      if (!volumeNumber) return json(request, { error: "Publication volume metadata is incomplete." }, 409);

      const pdfPath = `v${volumeNumber}-i${issue.issue_number}/${manuscriptId}-${versionId}.pdf`;
      const publicPdfUrl = `${url.replace(/\/$/, "")}/storage/v1/object/public/published-papers/${pdfPath}`;
      const appUrl = (Deno.env.get("APP_URL") || "https://aegis.siteracademynorge.no").replace(/\/$/, "");
      const landingUrl = new URL(landingPath, appUrl).toString();

      // The static article page must already be deployed and contain the manuscript ID,
      // exact public PDF URL, canonical URL and final title before any public object is written.
      let pageResponse: Response;
      try {
        pageResponse = await fetch(landingUrl, { signal: AbortSignal.timeout(8000), headers: { Accept: "text/html" } });
      } catch {
        return json(request, { error: "The article landing page could not be reached. Deploy its static page through GitHub Pages first." }, 409);
      }
      if (!pageResponse.ok || !pageResponse.headers.get("content-type")?.includes("text/html")) {
        return json(request, { error: "The article landing page must return a successful HTML response before publication." }, 409);
      }
      const pageHtml = (await pageResponse.text()).slice(0, 2_000_000);
      const requiredMarkers = [
        `data-aegis-manuscript-id="${manuscriptId}"`,
        `data-aegis-pdf-url="${publicPdfUrl}"`,
        `href="${landingUrl}"`,
        escapeHtml(manuscript.title),
        'content="noindex,nofollow"',
        'id="article-pending"',
        'data-aegis-public-pdf-link hidden'
      ];
      const missingMarker = requiredMarkers.find((marker) => !pageHtml.includes(marker));
      if (missingMarker) {
        return json(request, {
          error: "The deployed page must be an exact hidden, noindex draft for this accepted manuscript, with its immutable PDF path and canonical URL. Do not deploy the public version before the publication transaction succeeds."
        }, 409);
      }

      // The public object path contains both manuscript and version UUIDs and is never overwritten.
      const publicHead = await fetch(publicPdfUrl, { method: "HEAD", signal: AbortSignal.timeout(5000) });
      if (publicHead.ok) return json(request, { error: "The immutable publication PDF path already exists. Do not overwrite a published object." }, 409);
      if (publicHead.status !== 404) return json(request, { error: "The public PDF bucket could not be checked safely." }, 502);

      const { data: pdf, error: downloadError } = await admin.storage.from("manuscripts").download(version.storage_path);
      if (downloadError || !pdf) return json(request, { error: "The private manuscript PDF could not be retrieved." }, 400);
      if (pdf.size < 10 || pdf.size > 15 * 1024 * 1024) {
        return json(request, { error: "The selected PDF is outside the approved size range." }, 422);
      }
      const pdfBytes = new Uint8Array(await pdf.arrayBuffer());
      if (new TextDecoder().decode(pdfBytes.slice(0, 5)) !== "%PDF-" ||
          !new TextDecoder().decode(pdfBytes.slice(-2048)).includes("%%EOF")) {
        return json(request, { error: "The selected PDF failed server-side integrity checks." }, 422);
      }

      const { error: uploadError } = await admin.storage.from("published-papers").upload(
        pdfPath, new Blob([pdfBytes], { type: "application/pdf" }),
        { contentType: "application/pdf", upsert: false }
      );
      if (uploadError) return json(request, { error: "The immutable publication PDF could not be created: " + uploadError.message }, 409);

      const { data: articleId, error: publishError } = await admin.rpc("publish_accepted_manuscript_atomic", {
        p_admin_id: userId,
        p_manuscript_id: manuscriptId,
        p_version_id: versionId,
        p_issue_id: issueId,
        p_authors_display: authorsDisplay,
        p_first_page: firstPage,
        p_last_page: lastPage,
        p_landing_path: landingPath,
        p_pdf_path: pdfPath
      });
      if (publishError || !articleId) {
        await admin.storage.from("published-papers").remove([pdfPath]);
        return json(request, { error: "Publication transaction failed; the newly uploaded PDF was rolled back. " + (publishError?.message || "") }, 409);
      }
      return json(request, { success: true, articleId, pdfPath, publicPdfUrl, landingUrl, immutable: true });
    }

    return json(request, { error: "Unknown administrative action." }, 400);
  } catch (error) {
    return json(request, { error: error instanceof Error ? error.message : "Unexpected server error." }, 500);
  }
});
