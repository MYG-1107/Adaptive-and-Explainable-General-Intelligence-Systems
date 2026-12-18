const DEFAULT_APP_ORIGIN = "https://aegis.siteracademynorge.no";

function allowedOrigins(): Set<string> {
  const configured = Deno.env.get("ALLOWED_ORIGINS") || Deno.env.get("APP_URL") || DEFAULT_APP_ORIGIN;
  return new Set(configured.split(",").map((value) => value.trim().replace(/\/$/, "")).filter(Boolean));
}

export function corsFor(request: Request): HeadersInit {
  const origin = request.headers.get("Origin");
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-notification-cron-secret",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin"
  };
  if (origin && allowedOrigins().has(origin.replace(/\/$/, ""))) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

export function preflight(request: Request): Response {
  const origin = request.headers.get("Origin");
  if (origin && !allowedOrigins().has(origin.replace(/\/$/, ""))) {
    return new Response("Origin not allowed.", { status: 403, headers: corsFor(request) });
  }
  return new Response(null, { status: 204, headers: corsFor(request) });
}

export function originAllowed(request: Request): boolean {
  const origin = request.headers.get("Origin");
  return !origin || allowedOrigins().has(origin.replace(/\/$/, ""));
}
