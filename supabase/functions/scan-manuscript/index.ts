import { createClient } from "npm:@supabase/supabase-js@2";
import { corsFor, originAllowed, preflight } from "../_shared/cors.ts";

const json = (request: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsFor(request), "Content-Type": "application/json", "Cache-Control": "no-store" }
  });

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return preflight(request);
  if (request.method !== "POST") return json(request, { error: "Method not allowed." }, 405);
  if (!originAllowed(request)) return json(request, { error: "Origin not allowed." }, 403);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const scannerUrl = Deno.env.get("PDF_SECURITY_SERVICE_URL")?.replace(/\/$/, "");
  const scannerToken = Deno.env.get("PDF_SECURITY_SERVICE_TOKEN");
  if (!url || !anon || !service || !scannerUrl || !scannerToken) {
    return json(request, { error: "PDF malware scanning is not configured. Uploads are blocked until the security service is ready." }, 503);
  }

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json(request, { error: "Authentication required." }, 401);

  const caller = createClient(url, anon, { global: { headers: { Authorization: authorization } } });
  const { data: userData, error: authError } = await caller.auth.getUser();
  if (authError || !userData.user) return json(request, { error: "Invalid session." }, 401);

  let body: { storagePath?: string; action?: "cleanup" };
  try { body = await request.json(); } catch { return json(request, { error: "Invalid JSON body." }, 400); }
  const storagePath = String(body.storagePath || "");
  const pathMatch = storagePath.match(/^([0-9a-f-]{36})\/([0-9a-f-]{36})\/([0-9a-f-]{36})\.pdf$/i);
  if (!pathMatch || pathMatch[1].toLowerCase() !== userData.user.id.toLowerCase()) {
    return json(request, { error: "The upload path is invalid or is not owned by this account." }, 400);
  }

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: profile, error: profileError } = await admin.from("profiles")
    .select("role").eq("id", userData.user.id).single();
  if (profileError || profile?.role !== "author") return json(request, { error: "Only author accounts can upload manuscripts." }, 403);

  const manuscriptId = pathMatch[2];
  if (body.action === "cleanup") {
    const { data: registeredVersion } = await admin.from("manuscript_versions")
      .select("id").eq("storage_path", storagePath).maybeSingle();
    if (registeredVersion) return json(request, { error: "A registered manuscript version cannot be removed through upload cleanup." }, 409);
    const { error: removeError } = await admin.storage.from("manuscripts").remove([storagePath]);
    if (removeError) return json(request, { error: "Temporary upload cleanup failed: " + removeError.message }, 500);
    await admin.from("manuscript_file_scans").delete().eq("storage_path", storagePath).eq("uploaded_by", userData.user.id);
    return json(request, { success: true, removed: true });
  }

  const { data: privateDetails } = await admin.from("manuscript_private_details")
    .select("author_id").eq("manuscript_id", manuscriptId).maybeSingle();
  if (privateDetails && privateDetails.author_id !== userData.user.id) {
    return json(request, { error: "You do not own this manuscript." }, 403);
  }

  const { data: original, error: downloadError } = await admin.storage.from("manuscripts").download(storagePath);
  if (downloadError || !original) return json(request, { error: "The uploaded PDF could not be retrieved." }, 404);
  if (original.size === 0 || original.size > 15 * 1024 * 1024) {
    await admin.storage.from("manuscripts").remove([storagePath]);
    return json(request, { error: "PDF must be between 1 byte and 15 MB." }, 413);
  }

  try {
    const form = new FormData();
    form.append("file", new Blob([await original.arrayBuffer()], { type: "application/pdf" }), "manuscript.pdf");
    const scanResponse = await fetch(scannerUrl + "/scan", {
      method: "POST",
      headers: { "X-Scanner-Token": scannerToken },
      body: form,
      signal: AbortSignal.timeout(120_000)
    });
    if (!scanResponse.ok || scanResponse.headers.get("X-PDF-Scan-Status") !== "clean" ||
        scanResponse.headers.get("X-PDF-Metadata-Sanitized") !== "true") {
      const details = await scanResponse.text().catch(() => "");
      await admin.storage.from("manuscripts").remove([storagePath]);
      const code = scanResponse.status === 422 ? 422 : 503;
      return json(request, { error: "PDF security checks did not approve this file. The upload was removed.", details: details.slice(0, 500) }, code);
    }

    const cleanPdf = await scanResponse.blob();
    if (cleanPdf.type !== "application/pdf" || cleanPdf.size < 10 || cleanPdf.size > 15 * 1024 * 1024) {
      await admin.storage.from("manuscripts").remove([storagePath]);
      return json(request, { error: "The PDF scanner returned an invalid output file." }, 502);
    }
    const bytes = new Uint8Array(await cleanPdf.arrayBuffer());
    if (new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") {
      await admin.storage.from("manuscripts").remove([storagePath]);
      return json(request, { error: "The sanitised file is not a valid PDF." }, 502);
    }
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const sha256 = [...new Uint8Array(digest)].map((n) => n.toString(16).padStart(2, "0")).join("");
    const { error: uploadError } = await admin.storage.from("manuscripts").upload(storagePath, new Blob([bytes], { type: "application/pdf" }), {
      contentType: "application/pdf", upsert: true
    });
    if (uploadError) throw uploadError;

    const scannerVersion = scanResponse.headers.get("X-PDF-Scanner-Version") || "unknown";
    const { error: receiptError } = await admin.from("manuscript_file_scans").upsert({
      storage_path: storagePath,
      uploaded_by: userData.user.id,
      scan_status: "clean",
      scanner_name: "AEGIS PDF Security Service / ClamAV",
      scanner_version: scannerVersion,
      sha256,
      metadata_sanitized: true,
      findings: []
    });
    if (receiptError) throw receiptError;

    return json(request, { success: true, scanStatus: "clean", metadataSanitized: true, sha256 });
  } catch (error) {
    await admin.storage.from("manuscripts").remove([storagePath]);
    const message = error instanceof Error ? error.message : "Scanner service failed.";
    return json(request, { error: "The PDF security service is unavailable. The upload was removed. " + message.slice(0, 240) }, 503);
  }
});
