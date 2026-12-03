/**
 * Intervals.icu API proxy — Cloudflare Pages Function.
 *
 * Serves the Xert Training Dashboard at `GET /api/intervals/*` on the same
 * origin. It holds the Intervals.icu API key as a Worker secret
 * (`INTERVALS_ICU_API_KEY`, set with `wrangler pages secret put`) and adds the
 * Authorization header server-side. A key the rider entered in Settings is
 * sent in the `X-Intervals-Key` header and is preferred over the secret —
 * the Wahoo token works the same way, so the rider can keep the key in
 * their browser instead of as a Worker secret. Either way the key is never
 * logged, never returned, and never appears in an error.
 *
 * This is for one person's private deployment (Peter's own instance, behind
 * Cloudflare Access). It is deliberately NOT an open proxy:
 *  - Only GET requests are accepted.
 *  - Only the two read endpoints the dashboard uses are forwarded:
 *    `athlete/{id}/wellness` and `athlete/{id}/activities`.
 *  - No CORS headers are set, so only pages on this same origin can call it.
 *    Another site cannot use this proxy with Peter's key.
 *  - The key is never logged, never returned, and never appears in an error.
 *
 * The dashboard auto-detects this proxy (`GET /api/intervals/__ping`). When
 * it is absent (local use, or another rider running their own copy), the
 * dashboard falls back to calling Intervals.icu directly from the browser
 * with the rider's own API key from Settings. See `icuFetch` in index.html.
 *
 * @param {Object} context - Pages Function context ({ request, env, params }).
 * @returns {Promise<Response>} The upstream Intervals.icu response, or a
 *   plain-words JSON error.
 */
export async function onRequest(context) {
  const { request, env, params } = context;
  const url = new URL(request.url);
  const segments = params.path || [];

  // Health check the dashboard uses to detect this proxy. Answers even
  // before the secret is set, so the app can tell Peter the secret is missing.
  if (segments.length === 1 && segments[0] === "__ping") {
    return json({ ok: true, mode: "proxy" });
  }

  if (request.method !== "GET") {
    return json({ error: "method_not_allowed", message: "Only GET is supported." }, 405);
  }

  // Only the two read endpoints the dashboard needs. Anything else is refused
  // so this cannot be used as a general-purpose proxy for Intervals.icu.
  const allowed =
    segments.length === 3 &&
    segments[0] === "athlete" &&
    (segments[2] === "wellness" || segments[2] === "activities");
  if (!allowed) {
    return json({ error: "not_found", message: "That Intervals.icu path is not available through this proxy." }, 404);
  }

  // A key the rider entered in Settings is sent in the X-Intervals-Key
  // header and is preferred; otherwise the Worker secret is used. Neither
  // is ever logged or returned.
  const headerKey = request.headers.get("X-Intervals-Key");
  const apiKey = headerKey || env.INTERVALS_ICU_API_KEY;
  if (!apiKey) {
    return json(
      {
        error: "secret_not_set",
        message:
          "The Intervals.icu proxy is running but no API key is set. " +
          "Enter the key in Settings, or set it with: wrangler pages secret put INTERVALS_ICU_API_KEY",
      },
      503
    );
  }

  const upstream = "https://intervals.icu/api/v1/" + segments.join("/") + url.search;
  let res;
  try {
    res = await fetch(upstream, {
      method: "GET",
      headers: {
        // Intervals.icu authenticates an API key as Basic auth with the
        // literal username "API_KEY".
        Authorization: "Basic " + btoa("API_KEY:" + apiKey),
        Accept: "application/json",
      },
    });
  } catch (e) {
    return json({ error: "upstream_error", message: "Could not reach Intervals.icu." }, 502);
  }

  // Pass the upstream status and body through, but only as JSON — do not
  // forward upstream headers (they could carry anything).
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
