import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") || "https://aegis.siteracademynorge.no",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) return reply({ error: "Server environment is incomplete." }, 500);

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return reply({ error: "Authentication required." }, 401);

  const callerClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authorization } } });
  const { data: caller, error: callerError } = await callerClient.auth.getUser();
  if (callerError || !caller.user) return reply({ error: "Invalid session." }, 401);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: adminProfile, error: profileError } = await admin.from("profiles").select("role")
    .eq("id", caller.user.id).single();
  if (profileError || adminProfile?.role !== "admin") return reply({ error: "Administrator access required." }, 403);

  let payload: { fullName?: string; email?: string; expertiseKeywords?: string };
  try { payload = await request.json(); } catch { return reply({ error: "Invalid JSON request." }, 400); }
  const fullName = payload.fullName?.trim();
  const email = payload.email?.trim().toLowerCase();
  const expertiseKeywords = payload.expertiseKeywords?.trim();
  if (!fullName || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !expertiseKeywords) {
    return reply({ error: "Provide a valid institutional email, reviewer name, and expertise keywords." }, 400);
  }

  const appUrl = Deno.env.get("APP_URL") || "https://aegis.siteracademynorge.no";
  const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: appUrl + "/portal/?mode=set-password",
    data: { full_name: fullName, expertise_keywords: expertiseKeywords }
  });
  if (inviteError || !invited.user) {
    console.error("Reviewer invitation failed", { code: inviteError?.code || "unknown" });
    return reply({ error: "Reviewer invitation could not be created. Check the Supabase Auth logs and retry." }, 400);
  }

  const { error: metadataError } = await admin.auth.admin.updateUserById(invited.user.id, {
    app_metadata: { role: "reviewer" }
  });
  if (metadataError) return reply({ error: "Invitation was created but reviewer role setup failed. Contact the system administrator." }, 500);

  const { error: upsertError } = await admin.from("profiles").upsert({
    id: invited.user.id, email, full_name: fullName, expertise_keywords: expertiseKeywords,
    role: "reviewer", approval_status: "approved"
  }, { onConflict: "id" });
  if (upsertError) return reply({ error: "Invitation was created but the reviewer profile could not be saved." }, 500);

  return reply({ success: true, reviewerId: invited.user.id, message: "Invitation sent. The reviewer will set their own password using the secure invitation link." });
});
