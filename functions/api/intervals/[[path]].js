/**
 * Intervals.icu API proxy — Cloudflare Pages Function.
 *
 * Serves the Xert Training Dashboard at `/api/intervals/*` on the same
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
 *  - Only the endpoints the dashboard uses are forwarded, and only the
 *    methods it needs for each:
 *      GET  athlete/{id}/wellness, athlete/{id}/activities,
 *           athlete/{id}/events, athlete/{id}/wellness/{date}
 *      POST athlete/{id}/events (sick-day SICK events only)
 *      PUT  athlete/{id}/wellness/{date} (sick-day wellness comment only)
 *      DELETE athlete/{id}/events/{eventId} (removing a sick-day event)
 *    Anything else is refused, so this cannot be used as a general-purpose
 *    proxy for Intervals.icu. Every write happens only after the rider
 *    confirms it in the dashboard.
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

  if (request.method !== "GET" && request.method !== "POST" && request.method !== "PUT" && request.method !== "DELETE") {
    return json({ error: "method_not_allowed", message: "Only GET, POST, PUT and DELETE are supported." }, 405);
  }

  // Only the endpoints the dashboard uses, with only the method each one
  // needs. Anything else is refused so this cannot be used as a
  // general-purpose proxy for Intervals.icu.
  const isAthlete = segments.length >= 3 && segments[0] === "athlete" && !!segments[1];
  const method = request.method;
  let allowed = false;
  if (isAthlete && method === "GET" && segments.length === 3) {
    // athlete/{id}/wellness, /activities, /events (list)
    allowed = segments[2] === "wellness" || segments[2] === "activities" || segments[2] === "events";
  } else if (isAthlete && method === "GET" && segments.length === 4 && segments[2] === "wellness") {
    // athlete/{id}/wellness/{date} (one day's wellness)
    allowed = true;
  } else if (isAthlete && method === "POST" && segments.length === 3 && segments[2] === "events") {
    // athlete/{id}/events (create a SICK event)
    allowed = true;
  } else if (isAthlete && method === "PUT" && segments.length === 4 && segments[2] === "wellness") {
    // athlete/{id}/wellness/{date} (sick-day comment)
    allowed = true;
  } else if (isAthlete && method === "DELETE" && segments.length === 4 && segments[2] === "events") {
    // athlete/{id}/events/{eventId} (remove a SICK event)
    allowed = true;
  }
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
      method: method,
      headers: {
        // Intervals.icu authenticates an API key as Basic auth with the
        // literal username "API_KEY".
        Authorization: "Basic " + btoa("API_KEY:" + apiKey),
        Accept: "application/json",
        ...(method === "POST" || method === "PUT" ? { "Content-Type": "application/json" } : {}),
      },
      ...(method === "POST" || method === "PUT" || method === "DELETE" ? { body: await request.text() } : {}),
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
