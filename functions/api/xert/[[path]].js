/**
 * Xert API proxy — Cloudflare Pages Function (catch-all for /api/xert/*).
 *
 * Serves the Xert Training Dashboard at `/api/xert/v2/*` on the same origin.
 * It forwards the request to Xert's `https://www.xertonline.com/oauth/v2/*`
 * server-side and returns Xert's response to the app.
 *
 * Why this exists: Xert's API endpoints send no CORS headers
 * (`Access-Control-Allow-Origin`), so a direct browser fetch to them is
 * blocked and `fetch` throws "Failed to fetch" — which is why every data
 * load failed even though the dashboard was Connected. The token endpoint
 * has the same problem and is proxied separately at /api/xert/token
 * (functions/api/xert/token.js). Routing the API through this same-origin
 * proxy avoids the cross-origin fetch entirely. The dashboard calls this
 * endpoint first and falls back to a direct Xert fetch only when the proxy
 * is absent (local use without the Worker). See `apiRequest` in index.html.
 *
 * This is for one person's private deployment (Peter's own instance, behind
 * Cloudflare Access). It is deliberately NOT an open proxy:
 *  - The upstream is fixed to Xert's /oauth/v2/ API; the caller cannot
 *    choose another URL. Only paths under /api/xert/v2/ are forwarded.
 *  - The caller's own Bearer token is forwarded as-is; the proxy holds no
 *    credential and grants no access on its own. A request without a valid
 *    token gets Xert's 401, same as a direct call.
 *  - No CORS headers are set, so only pages on this same origin can call it.
 *    Another site cannot use this proxy with the rider's token.
 *  - The token and response bodies are never logged.
 *
 * @param {Object} context - Pages Function context ({ request, params }).
 * @returns {Promise<Response>} Xert's API response, or a plain-words
 *   JSON error.
 */
export async function onRequest(context) {
  const { request, params } = context;
  const segments = params.path || [];

  // Only /api/xert/v2/* is proxied. The token exchange lives at
  // /api/xert/token (functions/api/xert/token.js, a static route that takes
  // precedence over this catch-all). Anything else under /api/xert/ is not
  // an API route.
  if (segments.length < 1 || segments[0] !== "v2") {
    return json({ error: "not_found", message: "That Xert API path is not available through this proxy." }, 404);
  }

  // Only the methods the dashboard uses. The dashboard GETs data and POSTs
  // previews and confirmed changes; DELETE is used for overrides.
  if (request.method !== "GET" && request.method !== "POST" && request.method !== "DELETE") {
    return json({ error: "method_not_allowed", message: "Only GET, POST and DELETE are supported." }, 405);
  }

  const url = new URL(request.url);
  const upstream = "https://www.xertonline.com/oauth/" + segments.join("/") + url.search;

  // Forward the caller's Authorization (Bearer token) and content type/body.
  // The token is the rider's own; the proxy adds nothing and grants nothing.
  const headers = {};
  const auth = request.headers.get("Authorization");
  if (auth) headers["Authorization"] = auth;
  const contentType = request.headers.get("Content-Type");
  if (contentType) headers["Content-Type"] = contentType;
  headers["Accept"] = "application/json";

  let body = null;
  if (request.method === "POST" || request.method === "DELETE") {
    body = await request.text();
  }

  let res;
  try {
    res = await fetch(upstream, {
      method: request.method,
      headers: headers,
      body: body,
    });
  } catch (e) {
    return json({ error: "upstream_error", message: "Could not reach Xert." }, 502);
  }

  // Pass Xert's status and body through, but only as JSON — do not forward
  // upstream headers (they could carry anything).
  const text = await res.text();
  return new Response(text, {
    status: res.status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

/**
 * Small helper for JSON responses.
 *
 * @param {Object} obj - The object to serialise.
 * @param {number} [status=200] - HTTP status code.
 * @returns {Response} A JSON response with no caching.
 */
function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
