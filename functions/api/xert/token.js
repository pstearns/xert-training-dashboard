/**
 * Xert token-exchange proxy — Cloudflare Pages Function.
 *
 * Serves the Xert Training Dashboard at `POST /api/xert/token` on the same
 * origin. It forwards the PKCE token exchange to Xert's
 * `https://www.xertonline.com/oauth/token` server-side and returns Xert's
 * response to the app.
 *
 * Why this exists: Xert's `/oauth/token` endpoint does not send CORS headers
 * (`Access-Control-Allow-Origin`), so a browser fetch to it from the
 * dashboard's origin is blocked and `fetch` throws "Failed to fetch" — even
 * though the authorization itself succeeded on Xert's side. Exchanging the
 * code through this same-origin proxy avoids the cross-origin fetch entirely.
 * The dashboard calls this endpoint first and falls back to a direct Xert
 * fetch only when the proxy is absent (local use without the Worker).
 * See `exchangeCode` / `refreshAccess` in index.html.
 *
 * This is for one person's private deployment (Peter's own instance, behind
 * Cloudflare Access). It is deliberately NOT an open proxy:
 *  - Only POST requests are accepted.
 *  - Only the two token grants the dashboard uses are forwarded:
 *    `authorization_code` and `refresh_token`.
 *  - The upstream is fixed to Xert's token endpoint; the caller cannot
 *    choose another URL.
 *  - No CORS headers are set, so only pages on this same origin can call it.
 *    Another site cannot use this proxy to exchange codes.
 *  - The code verifier, authorization code, and tokens are never logged.
 *
 * The client ID is public by design (a PKCE public client, no secret), so
 * it is accepted from the request body and forwarded as-is. There is no
 * secret to hold server-side for this endpoint.
 *
 * @param {Object} context - Pages Function context ({ request, env }).
 * @returns {Promise<Response>} Xert's token response, or a plain-words
 *   JSON error.
 */
export async function onRequest(context) {
  const { request } = context;

  if (request.method !== "POST") {
    return json({ error: "method_not_allowed", message: "Only POST is supported." }, 405);
  }

  // Read the form body the dashboard sends. Only the two grants the
  // dashboard uses are accepted; anything else is refused.
  let form;
  try {
    form = await request.formData();
  } catch (e) {
    return json({ error: "bad_request", message: "The token request body could not be read." }, 400);
  }
  const grant = form.get("grant_type");
  if (grant !== "authorization_code" && grant !== "refresh_token") {
    return json({ error: "bad_request", message: "Only authorization_code and refresh_token grants are supported." }, 400);
  }

  // Forward the exact form fields to Xert's token endpoint. The upstream
  // is fixed — the caller cannot redirect this to another URL.
  const upstreamBody = new URLSearchParams();
  for (const [key, value] of form.entries()) {
    upstreamBody.append(key, value);
  }

  let res;
  try {
    res = await fetch("https://www.xertonline.com/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: upstreamBody.toString(),
    });
  } catch (e) {
    return json({ error: "upstream_error", message: "Could not reach Xert." }, 502);
  }

  // Pass Xert's status and body through, but only as JSON — do not forward
  // upstream headers (they could carry anything).
  const body = await res.text();
  return new Response(body, {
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
