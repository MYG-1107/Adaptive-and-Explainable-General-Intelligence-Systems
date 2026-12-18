import { createClient } from "npm:@supabase/supabase-js@2";
import { corsFor, originAllowed, preflight } from "../_shared/cors.ts";

const reply = (request: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsFor(request), "Content-Type": "application/json", "Cache-Control": "no-store" }
  });

const normaliseText = (value: string) =>
  value.normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, " ").trim();

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return preflight(request);
  if (request.method !== "POST") return reply(request, { error: "Method not allowed." }, 405);
  if (!originAllowed(request)) return reply(request, { error: "Origin not allowed." }, 403);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const prefix = Deno.env.get("CROSSREF_DOI_PREFIX")?.trim();
  const appUrl = (Deno.env.get("APP_URL") || "https://aegis.siteracademynorge.no").replace(/\/$/, "");
  if (!url || !anon || !service || !prefix) {
    return reply(request, { error: "Supabase and the publisher's registered Crossref DOI prefix must be configured." }, 503);
  }
  if (!/^10\.\d{4,9}$/.test(prefix)) {
    return reply(request, { error: "CROSSREF_DOI_PREFIX is not a valid registered Crossref prefix." }, 503);
  }

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return reply(request, { error: "Authentication required." }, 401);
  const caller = createClient(url, anon, { global: { headers: { Authorization: authorization } } });
  const { data: userData, error: authError } = await caller.auth.getUser();
  if (authError || !userData.user) return reply(request, { error: "Invalid session." }, 401);

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: profile, error: profileError } = await admin.from("profiles")
    .select("role").eq("id", userData.user.id).single();
  if (profileError || profile?.role !== "admin") return reply(request, { error: "Administrator access required." }, 403);

  let body: { articleId?: string; doi?: string };
  try { body = await request.json(); } catch { return reply(request, { error: "Invalid JSON request." }, 400); }
  const articleId = String(body.articleId || "").trim();
  const doi = String(body.doi || "").trim().toLowerCase();
  if (!articleId || !/^10\.\d{4,9}\/[A-Za-z0-9._;()/:+-]+$/.test(doi)) {
    return reply(request, { error: "Provide a published article ID and a valid DOI string." }, 400);
  }
  if (!doi.startsWith(prefix + "/")) {
    return reply(request, { error: "The DOI does not use the registered prefix assigned to this publisher." }, 409);
  }

  const { data: article, error: articleError } = await admin.from("published_articles")
    .select("id,title,landing_path,doi,is_published,issues(is_published,volumes(is_published))")
    .eq("id", articleId).single();
  if (articleError || !article) return reply(request, { error: "Published article record was not found." }, 404);
  if (!article.is_published || !article.issues?.is_published || !article.issues?.volumes?.is_published) {
    return reply(request, { error: "A DOI can only be attached to an article in a published issue and volume." }, 409);
  }
  if (article.doi && article.doi.toLowerCase() !== doi) {
    return reply(request, { error: "This article already has a different DOI. Contact the publisher; do not overwrite registered identifiers." }, 409);
  }

  const landingUrl = new URL(article.landing_path.replace(/^\/+/, ""), appUrl + "/").toString();
  let pageResponse: Response;
  try {
    pageResponse = await fetch(landingUrl, { signal: AbortSignal.timeout(10000), headers: { Accept: "text/html" } });
  } catch {
    return reply(request, { error: "The final indexable AEGIS landing page is not reachable yet." }, 409);
  }
  if (!pageResponse.ok || !pageResponse.headers.get("content-type")?.includes("text/html")) {
    return reply(request, { error: "The final article landing page must return HTML before a DOI can be recorded." }, 409);
  }
  const pageHtml = (await pageResponse.text()).slice(0, 2_000_000);
  if (!pageHtml.includes('name="robots" content="index,follow"') ||
      !pageHtml.includes(`<link rel="canonical" href="${landingUrl}"`) ||
      !pageHtml.includes(`data-aegis-manuscript-id="${articleId}"`)) {
    // The published_articles id is not the manuscript ID; the DOI record check below
    // also verifies the page title and canonical. Fetch the manuscript ID from the join.
    const { data: privateDetails } = await admin.from("manuscripts")
      .select("id,title").eq("title", article.title).limit(1);
    const matchingId = privateDetails?.find((item) => pageHtml.includes(`data-aegis-manuscript-id="${item.id}"`));
    if (!pageHtml.includes('name="robots" content="index,follow"') ||
        !pageHtml.includes(`<link rel="canonical" href="${landingUrl}"`) ||
        !matchingId) {
      return reply(request, { error: "The live article page is not the final, indexable page for this published manuscript." }, 409);
    }
  }

  const encodedDoi = doi.split("/").map(encodeURIComponent).join("/");
  let crossrefRecord: Record<string, unknown>;
  try {
    const response = await fetch(`https://api.crossref.org/works/${encodedDoi}`, {
      headers: { Accept: "application/json", "User-Agent": "AEGIS Journal DOI verification (mailto:service@siteracademynorge.no)" },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) return reply(request, { error: "Crossref did not return a registered record for this DOI. Deposit and wait for successful registration first." }, 409);
    const parsed = await response.json();
    crossrefRecord = parsed.message || {};
  } catch {
    return reply(request, { error: "Crossref verification is temporarily unavailable. No DOI was recorded." }, 503);
  }
  if (String(crossrefRecord.DOI || "").toLowerCase() !== doi ||
      !Array.isArray(crossrefRecord.title) ||
      !crossrefRecord.title.some((title: unknown) => normaliseText(String(title)) === normaliseText(article.title)) ||
      crossrefRecord.type !== "journal-article") {
    return reply(request, { error: "The registered Crossref metadata does not match this article's DOI, title and journal-article type." }, 409);
  }

  let resolved: Response;
  try {
    resolved = await fetch(`https://doi.org/${encodedDoi}`, {
      redirect: "follow",
      signal: AbortSignal.timeout(12000),
      headers: { Accept: "text/html" }
    });
  } catch {
    return reply(request, { error: "The DOI resolver could not reach the registered landing page." }, 409);
  }
  const finalUrl = new URL(resolved.url);
  if (!resolved.ok || finalUrl.origin !== new URL(landingUrl).origin ||
      finalUrl.pathname.replace(/\/$/, "") !== new URL(landingUrl).pathname.replace(/\/$/, "")) {
    return reply(request, { error: "The registered DOI does not resolve to the canonical AEGIS article landing page." }, 409);
  }

  const { error: updateError } = await admin.from("published_articles")
    .update({ doi }).eq("id", articleId).eq("is_published", true).is("doi", article.doi || null);
  if (updateError) return reply(request, { error: "The verified DOI could not be saved: " + updateError.message }, 409);

  const { error: auditError } = await admin.from("admin_audit_log").insert({
    actor_id: userData.user.id,
    action: "record_verified_doi",
    target_table: "published_articles",
    target_id: articleId,
    details: { doi, crossref_type: crossrefRecord.type, landing_url: landingUrl }
  });
  if (auditError) return reply(request, { error: "DOI was saved, but the administrator audit record failed. Review the audit log before continuing." }, 500);

  return reply(request, { success: true, doi, landingUrl, crossrefVerified: true, resolverVerified: true });
});
