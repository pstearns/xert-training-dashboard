/**
 * Garmin SpO2 proxy — Cloudflare Pages Function.
 *
 * Serves the Xert Training Dashboard at `/api/garmin/*` on the same
 * origin. It holds no data of its own: it exchanges the rider's Garmin
 * Personal API key for a short-lived JWT, calls Garmin's daily summaries
 * endpoint, and returns only the SpO2 series (date, daily average,
 * lowest, latest) for the requested range.
 *
 * The dashboard cannot call Garmin directly from the browser: Garmin's
 * Personal API sends no CORS headers, and the key-to-JWT exchange has
 * to happen server-side. This function is that server side, following
 * the same shape as the Intervals.icu proxy (`functions/api/intervals`):
 *
 *  - Only the endpoint the dashboard uses is forwarded, and only GET:
 *      GET  spo2?oldest=YYYY-MM-DD&newest=YYYY-MM-DD
 *    Anything else is refused, so this cannot be used as a
 *    general-purpose proxy for Garmin.
 *  - No CORS headers are set, so only pages on this same origin can
 *    call it. Another site cannot use this proxy with the rider's key.
 *  - The key is never logged, never returned, and never appears in an
 *    error. It arrives per request in the `X-Garmin-Key` header (a key
 *    entered in Settings, preferred) or from the `GARMIN_API_KEY`
 *    Worker secret. The JWT it is exchanged for lives only in the
 *    memory of this Worker, keyed by a hash of the key, and is
 *    re-exchanged an hour before it expires.
 *  - The response carries only the SpO2 numbers, not the full daily
 *    summaries (steps, stress, Body Battery and the rest stay behind).
 *
 * The dashboard auto-detects this proxy (`GET /api/garmin/__ping`).
 * When it is absent (local use, or another rider running their own
 * copy), the dashboard shows no SpO2 card — there is no direct mode
 * for Garmin, because the browser cannot reach Garmin's API at all.
 * See `garminFetch` in index.html.
 *
 * This is for one person's private deployment (Peter's own instance,
 * behind Cloudflare Access). The Garmin key is the rider's own
 * credential: keep it in Settings (this browser, synced to the
 * rider's own KV) or as a Worker secret — never in chat, in a file,
 * or in git.
 *
 * @param {Object} context - Pages Function context ({ request, env, params }).
 * @returns {Promise<Response>} The SpO2 series, or a plain-words JSON error.
 */

/** Garmin's Personal API base. */
const GARMIN_BASE = "https://personal.connectapi.garmin.com";
/** The token endpoint: a Personal API key goes in, a 24-hour JWT comes out. */
const TOKEN_URL = `${GARMIN_BASE}/personalapitoken-service/personal-api/personal-api-key/token`;
/** The daily summaries endpoint, one row per day including pulseOx. */
const DAILY_SUMMARIES_PATH = "/usersummary-service/v2/dailysummaries";

/** Upstream calls are abandoned after this long. */
const UPSTREAM_TIMEOUT_MS = 30000;

/**
 * A cached token is treated as expired this far before its `exp`, so a
 * call never starts with a token about to die mid-request.
 */
const TOKEN_SAFETY_MS = 60 * 60 * 1000;

/** In-memory token cache: SHA-256(key) -> { token, expMs }. */
const tokenCache = new Map();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * True when `value` is a real calendar date in YYYY-MM-DD form.
 * `new Date("2026-02-30")` rolls over to March, so the round-trip check
 * catches dates that look right but do not exist.
 */
function isValidDate(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** SHA-256 hex of a string. Used only to key the token cache. */
async function sha256Hex(value) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value)
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Decode a JWT's payload into an object. Throws when the token is
 * not a JWT with a readable payload.
 */
function jwtPayload(token) {
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new Error("Garmin's token endpoint did not return a JWT.");
  }
  const payload = parts[1].replace(/-/g, "+").replace(/_/g, "/");
  try {
    return JSON.parse(atob(payload + "=".repeat((4 - (payload.length % 4)) % 4)));
  } catch {
    throw new Error("Garmin's token endpoint returned a token that could not be read.");
  }
}

/**
 * Exchange a Personal API key for a JWT. The key is used for this one
 * call and never kept. A 401 means the key is wrong, expired or
 * revoked.
 */
async function exchangeToken(apiKey) {
  let response;
  try {
    response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { Authorization: `ApiKey ${apiKey}` },
      redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(`Could not reach Garmin's token endpoint: ${error.message}`);
  }
  if (response.status === 401) {
    throw new Error(
      "Garmin rejected the Personal API key (HTTP 401). The key may be " +
        "wrong, expired or revoked — create a new one in Garmin Connect " +
        "under Settings, Personal API Key."
    );
  }
  if (!response.ok) {
    throw new Error(`Garmin's token endpoint answered HTTP ${response.status}.`);
  }
  const token = (await response.text()).trim();
  if (!token) {
    throw new Error("Garmin's token endpoint returned an empty token.");
  }
  const exp = jwtPayload(token).exp;
  if (typeof exp !== "number") {
    throw new Error("Garmin's token has no expiry claim.");
  }
  return { token, expMs: exp * 1000 };
}

/**
 * Return a usable JWT for this key, exchanging it first when there is
 * no cached token or the cached one is within an hour of expiry.
 */
async function getToken(apiKey) {
  const keyHash = await sha256Hex(apiKey);
  const cached = tokenCache.get(keyHash);
  if (cached && Date.now() < cached.expMs - TOKEN_SAFETY_MS) {
    return cached.token;
  }
  const fresh = await exchangeToken(apiKey);
  if (tokenCache.size > 10) tokenCache.clear();
  tokenCache.set(keyHash, fresh);
  return fresh.token;
}

/** Drop the cached token for a key, so the next call re-exchanges. */
async function dropToken(apiKey) {
  tokenCache.delete(await sha256Hex(apiKey));
}

/**
 * Call one Garmin Personal API GET path with the caller's key.
 * Retries once after a 401 with a fresh token, and reports a date
 * range with no data as null.
 */
async function garmin(apiKey, path) {
  const call = async (token) => {
    try {
      return await fetch(`${GARMIN_BASE}${path}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
        redirect: "manual",
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
    } catch (error) {
      throw new Error(`Could not reach Garmin: ${error.message}`);
    }
  };

  let response = await call(await getToken(apiKey));
  if (response.status === 401) {
    await dropToken(apiKey);
    response = await call(await getToken(apiKey));
    if (response.status === 401) {
      throw new Error(
        "Garmin rejected the Personal API key (HTTP 401). The key may be " +
          "wrong, expired or revoked — create a new one in Garmin Connect " +
          "under Settings, Personal API Key."
      );
    }
  }
  if (response.status === 204) return null;
  if (response.status === 400) {
    throw new Error(
      "Garmin refused the request (HTTP 400). Check the date range — " +
        "this endpoint covers at most 90 days per call."
    );
  }
  if (response.status === 429) {
    const retryAfter = response.headers.get("Retry-After");
    throw new Error(
      "Garmin rate-limited the request (HTTP 429)." +
        (retryAfter ? ` Retry after ${retryAfter} seconds.` : " Try again shortly.")
    );
  }
  if (!response.ok) {
    throw new Error(`Garmin answered HTTP ${response.status}.`);
  }
  const text = await response.text();
  if (!text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Garmin answered with a response that was not JSON.");
  }
}

export async function onRequest(context) {
  const { request, env, params } = context;
  const url = new URL(request.url);
  const segments = params.path || [];

  // Health check the dashboard uses to detect this proxy. It also says
  // whether any key is available (a key sent in the header, or the
  // Worker's secret), so the dashboard knows whether SpO2 can load.
  // Answers even before the secret is set.
  if (segments.length === 1 && segments[0] === "__ping") {
    const headerKey = request.headers.get("X-Garmin-Key");
    return json({
      ok: true,
      mode: "proxy",
      key: !!(headerKey || env.GARMIN_API_KEY),
    });
  }

  if (request.method !== "GET") {
    return json({ error: "method_not_allowed", message: "Only GET is supported." }, 405);
  }

  // The one endpoint the dashboard uses. Anything else is refused so
  // this cannot be used as a general-purpose proxy for Garmin.
  if (!(segments.length === 1 && segments[0] === "spo2")) {
    return json({ error: "not_found", message: "That Garmin path is not available through this proxy." }, 404);
  }

  // A key the rider entered in Settings is sent in the X-Garmin-Key
  // header and is preferred; otherwise the Worker secret is used.
  // Neither is ever logged or returned.
  const headerKey = request.headers.get("X-Garmin-Key");
  const apiKey = headerKey || env.GARMIN_API_KEY;
  if (!apiKey) {
    return json(
      {
        error: "secret_not_set",
        message:
          "The Garmin proxy is running but no API key is set. " +
          "Enter the key in Settings, or set it with: wrangler pages secret put GARMIN_API_KEY",
      },
      503
    );
  }

  const oldest = url.searchParams.get("oldest");
  const newest = url.searchParams.get("newest");
  if (!isValidDate(oldest) || !isValidDate(newest)) {
    return json({ error: "bad_request", message: "oldest and newest must be dates like 2026-01-01." }, 400);
  }
  if (oldest > newest) {
    return json({ error: "bad_request", message: "oldest must not be after newest." }, 400);
  }
  const spanDays =
    (new Date(`${newest}T00:00:00Z`) - new Date(`${oldest}T00:00:00Z`)) /
      (24 * 60 * 60 * 1000) +
    1;
  if (spanDays > 90) {
    return json({ error: "bad_request", message: "This endpoint covers at most 90 days per call — split the range." }, 400);
  }

  let upstream;
  try {
    upstream = await garmin(
      apiKey,
      `${DAILY_SUMMARIES_PATH}?startDate=${oldest}&endDate=${newest}`
    );
  } catch (e) {
    return json({ error: "upstream_error", message: e.message }, 502);
  }

  // The daily summaries endpoint answers {data: [...]} — one row per
  // day, each with pulseOx {avgValue, minValue, latestValue}. Return
  // only the SpO2 numbers, oldest first, skipping days with none.
  const rows = Array.isArray(upstream) ? upstream : (upstream && upstream.data) || [];
  const days = [];
  rows.forEach(function (row) {
    if (!row || !row.calendarDate) return;
    var ox = row.pulseOx || null;
    if (!ox || ox.avgValue == null) return;
    days.push({
      date: String(row.calendarDate).slice(0, 10),
      avg: +ox.avgValue,
      min: ox.minValue != null ? +ox.minValue : null,
      latest: ox.latestValue != null ? +ox.latestValue : null,
    });
  });
  days.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  return json({ days: days });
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
