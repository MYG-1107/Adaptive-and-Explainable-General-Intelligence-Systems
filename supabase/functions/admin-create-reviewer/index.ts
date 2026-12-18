import { createClient } from "npm:@supabase/supabase-js@2";
import { corsFor, originAllowed, preflight } from "../_shared/cors.ts";

const reply = (request: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsFor(request), "Content-Type": "application/json", "Cache-Control": "no-store" }
  });

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return preflight(request);
  if (request.method !== "POST") return reply(request, { error: "Method not allowed" }, 405);
  if (!originAllowed(request)) return reply(request, { error: "Origin not allowed." }, 403);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) return reply(request, { error: "Server environment is incomplete." }, 500);

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return reply(request, { error: "Authentication required." }, 401);

  const callerClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authorization } } });
  const { data: caller, error: callerError } = await callerClient.auth.getUser();
  if (callerError || !caller.user) return reply(request, { error: "Invalid session." }, 401);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: adminProfile, error: profileError } = await admin.from("profiles").select("role")
    .eq("id", caller.user.id).single();
  if (profileError || adminProfile?.role !== "admin") return reply(request, { error: "Administrator access required." }, 403);

  let payload: { fullName?: string; email?: string; expertiseKeywords?: string };
  try { payload = await request.json(); } catch { return reply(request, { error: "Invalid JSON request." }, 400); }
  const fullName = payload.fullName?.trim();
  const email = payload.email?.trim().toLowerCase();
  const expertiseKeywords = payload.expertiseKeywords?.trim();
  if (!fullName || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !expertiseKeywords) {
    return reply(request, { error: "Provide a valid institutional email, reviewer name, and expertise keywords." }, 400);
  }

  const appUrl = Deno.env.get("APP_URL") || "https://aegis.siteracademynorge.no";
  const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: appUrl + "/portal/?mode=set-password",
    data: { full_name: fullName, expertise_keywords: expertiseKeywords }
  });
  if (inviteError || !invited.user) {
    return reply(request, { error: inviteError?.message || "Reviewer invitation could not be created." }, 400);
  }

  const { error: metadataError } = await admin.auth.admin.updateUserById(invited.user.id, {
    app_metadata: { role: "reviewer" }
  });
  if (metadataError) {
    await admin.auth.admin.deleteUser(invited.user.id);
    return reply(request, { error: "Reviewer role setup failed. The incomplete invitation was rolled back." }, 500);
  }

  const { error: upsertError } = await admin.from("profiles").upsert({
    id: invited.user.id, email, full_name: fullName, expertise_keywords: expertiseKeywords,
    role: "reviewer", approval_status: "approved"
  }, { onConflict: "id" });
  if (upsertError) {
    await admin.auth.admin.deleteUser(invited.user.id);
    return reply(request, { error: "Reviewer profile could not be saved. The incomplete invitation was rolled back." }, 500);
  }

  await admin.from("admin_audit_log").insert({
    actor_id: caller.user.id,
    action: "invite_reviewer",
    target_table: "profiles",
    target_id: invited.user.id,
    details: { reviewer_email: email, expertise_keywords: expertiseKeywords }
  });
  return reply(request, { success: true, reviewerId: invited.user.id, message: "Invitation sent. The reviewer will set their own password using the secure invitation link." });
});
