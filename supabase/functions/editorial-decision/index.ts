import { createClient } from "npm:@supabase/supabase-js@2";
import { corsFor, originAllowed, preflight } from "../_shared/cors.ts";

const reply = (request: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsFor(request), "Content-Type": "application/json", "Cache-Control": "no-store" }
  });

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return preflight(request);
  if (request.method !== "POST") return reply(request, { error: "Method not allowed." }, 405);
  if (!originAllowed(request)) return reply(request, { error: "Origin not allowed." }, 403);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return reply(request, { error: "Server environment is incomplete." }, 500);

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return reply(request, { error: "Authentication required." }, 401);
  const callerClient = createClient(url, anon, { global: { headers: { Authorization: authorization } } });
  const { data: caller, error: callerError } = await callerClient.auth.getUser();
  if (callerError || !caller.user) return reply(request, { error: "Invalid session." }, 401);

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: profile, error: profileError } = await admin.from("profiles")
    .select("role").eq("id", caller.user.id).single();
  if (profileError || profile?.role !== "admin") return reply(request, { error: "Administrator access required." }, 403);

  let body: { manuscriptId?: string; decision?: string; authorMessage?: string; internalNotes?: string };
  try { body = await request.json(); } catch { return reply(request, { error: "Invalid JSON request." }, 400); }
  const manuscriptId = body.manuscriptId?.trim();
  const authorMessage = body.authorMessage?.trim();
  const internalNotes = body.internalNotes?.trim() || null;
  const allowedDecisions = ["Accepted", "Revisions Required", "Rejected"];
  if (!manuscriptId || !allowedDecisions.includes(body.decision || "") || !authorMessage) {
    return reply(request, { error: "Manuscript, final decision, and author decision letter are required." }, 400);
  }

  const { data, error } = await admin.rpc("record_editorial_decision_atomic", {
    p_admin_id: caller.user.id,
    p_manuscript_id: manuscriptId,
    p_decision: body.decision,
    p_author_message: authorMessage,
    p_internal_notes: internalNotes
  });
  if (error) return reply(request, { error: error.message }, 409);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.decision_id || !row?.notification_id) {
    return reply(request, { error: "The editorial decision transaction returned no decision or notification record." }, 500);
  }

  return reply(request, {
    success: true,
    decisionId: row.decision_id,
    notificationId: row.notification_id,
    emailQueued: true,
    emailSent: false,
    message: "Editorial decision and notification job were saved atomically. Delivery will be reported by the notification queue."
  });
});
