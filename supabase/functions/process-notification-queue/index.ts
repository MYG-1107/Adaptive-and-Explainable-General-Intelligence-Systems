import { createClient } from "npm:@supabase/supabase-js@2";
import { corsFor, originAllowed, preflight } from "../_shared/cors.ts";

type QueueItem = {
  id: string;
  notification_type: string;
  recipient_email: string;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
};

const reply = (request: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsFor(request), "Content-Type": "application/json", "Cache-Control": "no-store" }
  });

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]!));

async function authenticate(request: Request, url: string, anon: string, admin: ReturnType<typeof createClient>) {
  const authorization = request.headers.get("Authorization");
  if (authorization?.startsWith("Bearer ")) {
    const caller = createClient(url, anon, { global: { headers: { Authorization: authorization } } });
    const { data, error } = await caller.auth.getUser();
    if (error || !data.user) return false;
    const { data: profile } = await admin.from("profiles").select("role").eq("id", data.user.id).single();
    return profile?.role === "admin";
  }
  const secret = Deno.env.get("NOTIFICATION_CRON_SECRET");
  return Boolean(secret && request.headers.get("X-Notification-Cron-Secret") === secret);
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return preflight(request);
  if (request.method !== "POST") return reply(request, { error: "Method not allowed." }, 405);
  if (!originAllowed(request)) return reply(request, { error: "Origin not allowed." }, 403);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const resendKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("EMAIL_FROM");
  if (!url || !anon || !service) return reply(request, { error: "Server environment is incomplete." }, 500);

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  if (!await authenticate(request, url, anon, admin)) {
    return reply(request, { error: "Administrator authentication or scheduler secret is required." }, 403);
  }
  if (!resendKey || !from) {
    return reply(request, { error: "Resend API key and EMAIL_FROM must be configured before notifications can be delivered." }, 503);
  }

  const { data: jobs, error: claimError } = await admin.rpc("claim_notification_batch", { p_limit: 20 });
  if (claimError) return reply(request, { error: "Notification queue could not be claimed: " + claimError.message }, 500);

  let sent = 0;
  let failed = 0;
  for (const item of (jobs || []) as QueueItem[]) {
    try {
      if (item.notification_type !== "editorial_decision") {
        throw new Error("Unsupported notification type: " + item.notification_type);
      }
      const payload = item.payload || {};
      const authorName = escapeHtml(String(payload.author_name || "Author"));
      const decision = escapeHtml(String(payload.decision || ""));
      const authorMessage = escapeHtml(String(payload.author_message || "")).replace(/\n/g, "<br>");
      const portalUrl = String(payload.portal_url || "https://aegis.siteracademynorge.no/portal/");
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + resendKey,
          "Content-Type": "application/json",
          // Queue row UUID remains the idempotency key across retries, avoiding duplicate author email.
          "Idempotency-Key": item.id
        },
        body: JSON.stringify({
          from,
          to: [item.recipient_email],
          subject: "AEGIS manuscript decision: " + decision,
          html: "<p>Dear " + authorName + ",</p>" +
            "<p>The editorial decision for your AEGIS submission is <strong>" + decision + "</strong>.</p>" +
            "<p>" + authorMessage + "</p>" +
            '<p><a href="' + portalUrl + '">Open AEGIS Editorial Portal</a></p>' +
            "<p>AEGIS Editorial Office<br>Published by SITER Academy, Norway</p>"
        })
      });
      const responseBody = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(String(responseBody?.message || "Resend returned HTTP " + response.status));

      const providerId = String(responseBody?.id || "");
      const { error: updateError } = await admin.from("notification_queue").update({
        status: "sent", sent_at: new Date().toISOString(), provider_message_id: providerId,
        last_error: null, locked_at: null
      }).eq("id", item.id);
      if (updateError) throw updateError;

      const decisionId = String(payload.decision_id || "");
      if (decisionId) {
        const { error: decisionUpdateError } = await admin.from("editorial_decisions")
          .update({ notified_at: new Date().toISOString() }).eq("id", decisionId);
        if (decisionUpdateError) throw decisionUpdateError;
      }
      sent += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Notification delivery failed.";
      const dead = item.attempts >= item.max_attempts;
      const delaySeconds = Math.min(24 * 60 * 60, 60 * (2 ** Math.min(item.attempts, 10)));
      await admin.from("notification_queue").update({
        status: dead ? "dead_letter" : "failed",
        next_attempt_at: new Date(Date.now() + delaySeconds * 1000).toISOString(),
        last_error: message.slice(0, 2000),
        locked_at: null
      }).eq("id", item.id);
      failed += 1;
    }
  }
  return reply(request, { success: true, claimed: (jobs || []).length, sent, failed });
});
