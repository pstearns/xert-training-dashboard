/**
 * Settings store — Cloudflare Pages Function.
 *
 * Serves the Xert Training Dashboard at `/api/settings` on the same origin.
 * It stores the rider's Settings (races, Wahoo ride list, Intervals.icu
 * athlete ID, theme) in a Cloudflare KV namespace, keyed to the rider, so
 * the settings survive reloads and follow the rider across devices.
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
 *    localStorage path — the app treats it as non-fatal, and says so in
 *    Settings instead of failing silently.
 *
 * This is for one person's private deployment (Peter's own instance, behind
 * Cloudflare Access). It is deliberately NOT an open store:
 *  - Only GET (read) and PUT/POST/PATCH (save) are accepted.
 *  - The caller is identified as the one allowed email,
 *    logixforgeai@gmail.com. The Access policy on the custom domain allows
 *    only that email, so a request that reached this function on that
 *    hostname was already authenticated by Access as that email. The
 *    `CF-Access-Authenticated-User-Email` header is read when Cloudflare
 *    forwards it, but it is NOT relied on alone: it is not reliably
 *    forwarded to Pages Functions, which is why the original header-only
 *    code silently stored everything under the shared "settings:local" key
 *    and the real per-user key was never written.
 *  - The KV key is "settings:<email>" on the Access-protected custom
 *    domain. Any other hostname gets no access to that key: localhost /
 *    127.0.0.1 uses the "settings:local" key for local development, and
 *    every other hostname (the public pages.dev URL, preview deployments)
 *    is refused with 401, so the dashboard must be opened at the custom
 *    domain to sync. That also keeps the settings off the public URL,
 *    which has no Access login in front of it.
 *  - The body must be a JSON object; it is stored as a single KV value (a
 *    JSON string).
 *  - Xert OAuth tokens are NEVER stored here. Tokens stay in browser
 *    localStorage (per device, by design).
 *  - No CORS headers are set, so only pages on this same origin can call it.
 *  - Settings contents are never logged.
 *
 * @param {Object} context - Pages Function context ({ request, env }).
 * @returns {Promise<Response>} The stored settings JSON, or a plain-words
 *   JSON error.
 */

// The one email the Access policy allows, and the one hostname Access
// protects. Keep these in step with the Access application: if the policy
// ever allows another email, this function must key per email from the
// header instead of assuming the single owner.
const ALLOWED_EMAIL = "logixforgeai@gmail.com";
const SYNC_HOST = "myxert.logixforgeai.com";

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

  // Identify the caller. First the Access email header, when Cloudflare
  // forwards it. A header naming anyone other than the allowed email is
  // refused outright.
  const headerEmail = request.headers.get("CF-Access-Authenticated-User-Email");
  if (headerEmail && headerEmail !== ALLOWED_EMAIL) {
    return json({ error: "forbidden", message: "That account is not allowed to use this settings store." }, 403);
  }
  if (headerEmail === ALLOWED_EMAIL) {
    return handleForKey(request, env, "settings:" + ALLOWED_EMAIL);
  }

  // No email header. Fall back to the hostname: the custom domain is
  // Access-protected and its policy allows only the one email, so a
  // request that reached this function on that hostname was already
  // authenticated by Access as that email. This is the path the live site
  // actually takes, since the header is not reliably forwarded to Pages
  // Functions.
  let host = "";
  try { host = new URL(request.url).hostname; } catch (e) { host = ""; }
  if (host === SYNC_HOST) {
    return handleForKey(request, env, "settings:" + ALLOWED_EMAIL);
  }

  // Local development only: localhost / 127.0.0.1 uses a single fixed key.
  if (host === "localhost" || host === "127.0.0.1") {
    return handleForKey(request, env, "settings:local");
  }

  // Any other hostname (the public pages.dev URL, preview deployments) has
  // no Access identity, so refuse rather than silently using the shared
  // local key. The dashboard must be opened at the custom domain to sync.
  return json({ error: "not_authenticated", message: "Open the dashboard at https://myxert.logixforgeai.com to sync settings." }, 401);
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
