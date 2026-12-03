/**
 * Settings store — Cloudflare Pages Function.
 *
 * Serves the Xert Training Dashboard at `/api/settings` on the same origin.
 * It stores the rider's Settings (races, Wahoo ride list, Intervals.icu
 * athlete ID, theme) in a Cloudflare KV namespace, keyed to the rider's
 * Cloudflare Access email, so the settings survive reloads and follow the
 * rider across devices.
 *
 * Two modes, by design:
 *  - Local mode (the default): the app stores Settings in the browser
 *    (localStorage) only. That is all the public repo needs — it works out
 *    of the box with zero Cloudflare setup, no KV namespace, no binding.
 *    When this endpoint is absent (local use, or another rider's copy
 *    without the binding) the app silently continues on localStorage.
 *  - Synced mode (Peter's personal deployment): on a Cloudflare deployment
 *    with the KV binding, Settings are ALSO synced to KV, in addition to
 *    localStorage. The browser copy remains the working copy; KV is the
 *    cross-device copy. A failed settings fetch or save never breaks the
 *    localStorage path — the app treats it as non-fatal.
 *
 * This is for one person's private deployment (Peter's own instance, behind
 * Cloudflare Access). It is deliberately NOT an open store:
 *  - Only GET (read) and PUT/POST/PATCH (save) are accepted.
 *  - The caller is identified from the Cloudflare Access headers Cloudflare
 *    injects for Access-protected requests. Only the email
 *    logixforgeai@gmail.com is allowed (the Access policy already restricts
 *    the site to that email; this enforces the same allowlist here). Any
 *    other email gets 403.
 *  - The KV key is "settings:<email>". The body must be a JSON object; it
 *    is stored as a single KV value (a JSON string).
 *  - Xert OAuth tokens and the Intervals.icu API key are NEVER stored here.
 *    Tokens stay in browser localStorage; the key stays a Worker secret.
 *  - No CORS headers are set, so only pages on this same origin can call it.
 *  - Settings contents are never logged.
 *
 * @param {Object} context - Pages Function context ({ request, env }).
 * @returns {Promise<Response>} The stored settings JSON, or a plain-words
 *   JSON error.
 */
export async function onRequest(context) {
  const { request, env } = context;

  if (request.method !== "GET" && request.method !== "PUT" && request.method !== "POST" && request.method !== "PATCH") {
    return json({ error: "method_not_allowed", message: "Only GET and PUT are supported." }, 405);
  }

  // The KV binding is set on the Pages project (dashboard + wrangler.toml).
  // Without it (local use, or a copy without the binding) there is no store
  // to read or write — the app falls back to localStorage, so answer that
  // the store is unavailable rather than failing.
  if (!env.SETTINGS_KV) {
    return json({ error: "store_unavailable", message: "The settings store is not configured on this deployment." }, 503);
  }

  // Identify the caller from the Cloudflare Access headers. Cloudflare
  // injects CF-Access-Authenticated-User-Email for Access-protected
  // requests; that is the identity the Access policy already checked. The
  // JWT assertion header is present on the same requests but verifying it
  // needs the Access team's public keys, so the email header is the
  // practical identity here. Only the one allowed email may read or write.
  const email = request.headers.get("CF-Access-Authenticated-User-Email");
  if (!email) {
    // No Access header: this is local dev (or a request that did not come
    // through Access). Use a single fixed key so the store still works
    // locally; the live site is Access-protected, so this path is never
    // reachable there with another rider's email.
    return handleLocalDev(request, env);
  }
  if (email !== "logixforgeai@gmail.com") {
    return json({ error: "forbidden", message: "That account is not allowed to use this settings store." }, 403);
  }
  return handleForKey(request, env, "settings:" + email);
}

/**
 * Handles a settings read/write for one KV key.
 *
 * @param {Request} request - The incoming request.
 * @param {Object} env - The Function environment (SETTINGS_KV binding).
 * @param {string} key - The KV key ("settings:<email>" or the local-dev key).
 * @returns {Promise<Response>} The stored settings, or a plain-words error.
 */
async function handleForKey(request, env, key) {
  if (request.method === "GET") {
    let raw = null;
    try {
      raw = await env.SETTINGS_KV.get(key);
    } catch (e) {
      return json({ error: "store_error", message: "Could not read the settings store." }, 502);
    }
    if (!raw) return json({ settings: null });
    let settings = null;
    try {
      settings = JSON.parse(raw);
    } catch (e) {
      return json({ error: "store_error", message: "The stored settings could not be read." }, 502);
    }
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
      return json({ error: "store_error", message: "The stored settings could not be read." }, 502);
    }
    return json({ settings: settings });
  }

  // PUT / POST / PATCH: save. The body must be a JSON object. It is stored
  // as a single KV value; nothing about it is logged.
  let body = null;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: "bad_request", message: "Send the settings as a JSON object." }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ error: "bad_request", message: "Send the settings as a JSON object." }, 400);
  }
  try {
    await env.SETTINGS_KV.put(key, JSON.stringify(body));
  } catch (e) {
    return json({ error: "store_error", message: "Could not save the settings." }, 502);
  }
  return json({ ok: true });
}

/**
 * Local-dev path: no Access header, so no Access identity. Uses a single
 * fixed key. Only reachable when the site is run without Access (local
 * development); the live site is Access-protected, so this never serves
 * another rider's data.
 *
 * @param {Request} request - The incoming request.
 * @param {Object} env - The Function environment (SETTINGS_KV binding).
 * @returns {Promise<Response>} The stored settings, or a plain-words error.
 */
function handleLocalDev(request, env) {
  return handleForKey(request, env, "settings:local");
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
