import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({
  "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
}[char]!));

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return reply({ error: "Server environment is incomplete." }, 500);
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return reply({ error: "Authentication required." }, 401);
  const callerClient = createClient(url, anon, { global: { headers: { Authorization: authorization } } });
  const { data: caller, error: callerError } = await callerClient.auth.getUser();
  if (callerError || !caller.user) return reply({ error: "Invalid session." }, 401);
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: profile, error: profileError } = await admin.from("profiles")
    .select("role").eq("id", caller.user.id).single();
  if (profileError || profile?.role !== "admin") return reply({ error: "Administrator access required." }, 403);

  let body: { manuscriptId?: string; decision?: string; authorMessage?: string; internalNotes?: string };
  try { body = await request.json(); } catch { return reply({ error: "Invalid JSON request." }, 400); }
  const manuscriptId = body.manuscriptId?.trim();
  const decision = body.decision;
  const authorMessage = body.authorMessage?.trim();
  const internalNotes = body.internalNotes?.trim() || null;
  if (!manuscriptId || !["Accepted","Revisions Required","Rejected"].includes(decision || "") || !authorMessage) {
    return reply({ error: "Manuscript, final decision, and author decision letter are required." }, 400);
  }

  const { data: manuscript, error: manuscriptError } = await admin.from("manuscripts")
    .select("id,status").eq("id", manuscriptId).single();
  if (manuscriptError || !manuscript) return reply({ error: "Manuscript was not found." }, 404);
  if (manuscript.status !== "Under Review") {
    return reply({ error: "A final editorial decision can be recorded only after the manuscript has entered the review stage." }, 409);
  }
  const { data: assignments, error: assignmentError } = await admin.from("reviewer_assignments")
    .select("reviewer_id,round_number").eq("manuscript_id", manuscriptId);
  if (assignmentError || !assignments?.length) return reply({ error: "At least one reviewer must be assigned before an editorial decision." }, 409);
  const currentRound = Math.max(...assignments.map((item) => item.round_number));
  const currentAssignments = assignments.filter((item) => item.round_number === currentRound);
  const { data: submittedReviews, error: reviewsError } = await admin.from("reviews")
    .select("reviewer_id").eq("manuscript_id", manuscriptId).eq("round_number", currentRound);
  const submittedReviewerIds = new Set((submittedReviews || []).map((item) => item.reviewer_id));
  if (reviewsError || currentAssignments.some((item) => !submittedReviewerIds.has(item.reviewer_id))) {
    return reply({ error: "Wait until every reviewer assigned in the current round has submitted their review." }, 409);
  }

  const { data: privateDetails, error: detailError } = await admin.from("manuscript_private_details")
    .select("author_id").eq("manuscript_id", manuscriptId).single();
  if (detailError || !privateDetails) return reply({ error: "Manuscript author record was not found." }, 404);
  const { data: userRecord, error: authorError } = await admin.auth.admin.getUserById(privateDetails.author_id);
  if (authorError || !userRecord.user?.email) return reply({ error: "Author email address is unavailable." }, 400);

  const { error: decisionError } = await admin.from("editorial_decisions").insert({
    manuscript_id: manuscriptId, editor_id: caller.user.id,
    decision, author_message: authorMessage, internal_notes: internalNotes
  });
  if (decisionError) return reply({ error: decisionError.message }, 400);
  const { error: statusError } = await admin.from("manuscripts").update({ status: decision }).eq("id", manuscriptId);
  if (statusError) return reply({ error: "Decision was recorded, but manuscript status update failed." }, 500);

  let emailSent = false;
  let emailError: string | null = null;
  const resendKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("EMAIL_FROM");
  if (resendKey && from) {
    const appUrl = Deno.env.get("APP_URL") || "https://aegis.siteracademynorge.no";
    const authorName = escapeHtml(userRecord.user.user_metadata?.full_name || "Author");
    const messageHtml = escapeHtml(authorMessage).replace(/\n/g, "<br>");
    try {
      const emailResponse = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: "Bearer " + resendKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          from,
          to: [userRecord.user.email],
          subject: "AEGIS manuscript decision: " + decision,
          html: "<p>Dear " + authorName + ",</p>" +
            "<p>The editorial decision for your AEGIS submission is <strong>" + decision + "</strong>.</p>" +
            "<p>" + messageHtml + "</p>" +
            "<p>Sign in to the AEGIS Editorial Portal to view the decision and any released reviewer feedback.</p>" +
            '<p><a href="' + appUrl + '/portal/">Open AEGIS Editorial Portal</a></p>' +
            "<p>AEGIS Editorial Office<br>Published by SITER Academy, Norway</p>"
        })
      });
      emailSent = emailResponse.ok;
      if (!emailSent) emailError = await emailResponse.text();
    } catch (error) {
      // The decision is already committed. Report mail transport failure as a warning,
      // rather than returning an ambiguous server error that could trigger duplicate decisions.
      emailError = error instanceof Error ? error.message : "Email provider request failed.";
    }
  } else {
    emailError = "Email provider not configured; decision is saved in the portal.";
  }

  const { data: latestDecision } = await admin.from("editorial_decisions").select("id")
    .eq("manuscript_id", manuscriptId).order("created_at", { ascending: false }).limit(1).single();
  if (latestDecision) await admin.from("editorial_decisions").update({ notified_at: emailSent ? new Date().toISOString() : null })
    .eq("id", latestDecision.id);
  return reply({ success: true, emailSent, emailWarning: emailSent ? null : emailError });
});
