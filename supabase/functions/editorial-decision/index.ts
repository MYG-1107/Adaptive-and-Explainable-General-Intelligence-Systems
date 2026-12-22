import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") || "https://aegis.siteracademynorge.no",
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

  const { data: authorId, error: decisionError } = await admin.rpc("record_editorial_decision_as_admin", {
    p_admin_id: caller.user.id,
    p_manuscript_id: manuscriptId,
    p_decision: decision,
    p_author_message: authorMessage,
    p_internal_notes: internalNotes
  });
  if (decisionError || !authorId) {
    return reply({ error: decisionError?.message || "The editorial decision could not be committed." }, 409);
  }

  const { data: userRecord, error: authorError } = await admin.auth.admin.getUserById(authorId);
  const authorEmail = !authorError ? userRecord.user?.email : null;
  let emailSent = false;
  let emailError: string | null = authorEmail ? null : "The decision is saved, but the author email address could not be retrieved.";
  const resendKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("EMAIL_FROM");
  if (authorEmail && resendKey && from) {
    const appUrl = Deno.env.get("APP_URL") || "https://aegis.siteracademynorge.no";
    const authorName = escapeHtml(userRecord.user.user_metadata?.full_name || "Author");
    const messageHtml = escapeHtml(authorMessage).replace(/\n/g, "<br>");
    try {
      const emailResponse = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: "Bearer " + resendKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          from,
          to: [authorEmail],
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
      if (!emailSent) {
        await emailResponse.text().catch(() => "");
        emailError = "The email provider did not confirm delivery (HTTP " + emailResponse.status + ").";
      }
    } catch (error) {
      // The decision is already committed. Report mail transport failure as a warning,
      // rather than returning an ambiguous server error that could trigger duplicate decisions.
      emailError = "Email provider request failed; check the Supabase Function logs.";
    }
  } else if (!emailError) {
    emailError = "Email provider not configured; decision is saved in the portal.";
  }

  const { data: latestDecision } = await admin.from("editorial_decisions").select("id")
    .eq("manuscript_id", manuscriptId).order("created_at", { ascending: false }).limit(1).single();
  if (latestDecision) await admin.from("editorial_decisions").update({ notified_at: emailSent ? new Date().toISOString() : null })
    .eq("id", latestDecision.id);
  return reply({ success: true, emailSent, emailWarning: emailSent ? null : emailError });
});
