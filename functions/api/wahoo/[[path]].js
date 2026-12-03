/**
 * Wahoo SYSTM API proxy — Cloudflare Pages Function (catch-all for /api/wahoo/*).
 *
 * Serves the Xert Training Dashboard at `/api/wahoo/*` on the same origin.
 * It forwards requests to SYSTM's GraphQL API
 * (`https://api.thesufferfest.com/graphql`) server-side, so the browser
 * never hits CORS and never talks to SYSTM directly.
 *
 * Why this exists, and why it is SYSTM's GraphQL API and not the official
 * Wahoo Cloud API: the official Wahoo Cloud API does NOT expose the SYSTM
 * workout library (it only exposes completed workouts and plans), so it
 * cannot supply the list of rides the rider has not done. SYSTM's own
 * (undocumented) GraphQL API does — the same API the open-source
 * suffersync tool (github.com/bakermat/suffersync) uses. The queries below
 * are taken from suffersync, which is the working reference for this API.
 *
 * Two operations, both POST:
 *  - `/api/wahoo/auth` — exchange a SYSTM username/password for a token.
 *    Body: {username, password}. Forwards the Login mutation. Returns
 *    {token} (and the rider's name when SYSTM returns it). The credentials
 *    are never logged and are not stored anywhere server-side; the token
 *    is returned to the browser, which stores it in localStorage like the
 *    Xert tokens.
 *  - `/api/wahoo/library` — fetch workouts with the caller's Bearer token.
 *    Body: {operation: "plans", startDate, endDate} for the plan calendar
 *    (GetUserPlansRange), or {operation: "workout", id} for one workout's
 *    details (GetWorkouts). The GraphQL query strings are fixed server-side
 *    (from suffersync); the caller supplies only the operation and its
 *    variables, so it cannot run arbitrary GraphQL. The caller's Bearer
 *    token is forwarded as Authorization. Returns SYSTM's data as JSON.
 *
 * This is for one person's private deployment (Peter's own instance, behind
 * Cloudflare Access). It is deliberately NOT an open proxy:
 *  - The upstream is fixed to SYSTM's GraphQL endpoint; the caller cannot
 *    choose another URL. Only the three operations above are forwarded.
 *  - The SYSTM credentials and token are never logged, never returned
 *    except as the auth result, and never appear in an error.
 *  - No CORS headers are set, so only pages on this same origin can call it.
 *    Another site cannot use this proxy with the rider's token.
 *  - SYSTM's API is undocumented and can change; if it does, this proxy
 *    returns a plain-words error and the dashboard falls back to the manual
 *    paste box for the Wahoo list.
 *
 * @param {Object} context - Pages Function context ({ request, params }).
 * @returns {Promise<Response>} SYSTM's response, or a plain-words JSON error.
 */
export async function onRequest(context) {
  const { request, params } = context;
  const segments = params.path || [];

  if (request.method !== "POST") {
    return json({ error: "method_not_allowed", message: "Only POST is supported." }, 405);
  }

  const op = segments.length === 1 ? segments[0] : null;
  if (op !== "auth" && op !== "library") {
    return json({ error: "not_found", message: "That Wahoo path is not available through this proxy." }, 404);
  }

  let body = null;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: "bad_request", message: "Send a JSON object." }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ error: "bad_request", message: "Send a JSON object." }, 400);
  }

  const upstream = "https://api.thesufferfest.com/graphql";

  if (op === "auth") {
    return auth(request, upstream, body);
  }
  return library(request, upstream, body);
}

/**
 * Exchanges a SYSTM username/password for a token (the Login mutation).
 * The credentials are forwarded to SYSTM and never logged or stored.
 *
 * @param {Request} request - The incoming request (unused except for symmetry).
 * @param {string} upstream - SYSTM's GraphQL endpoint.
 * @param {Object} body - {username, password}.
 * @returns {Promise<Response>} {token, name} or a plain-words error.
 */
async function auth(request, upstream, body) {
  const username = String(body.username || "").trim();
  const password = String(body.password || "");
  if (!username || !password) {
    return json({ error: "bad_request", message: "Enter your SYSTM email and password." }, 400);
  }

  // The Login mutation, from suffersync. The appInformation identifies a
  // web client; the installId is the same fixed value suffersync uses.
  // Only the token (and a friendly name) are read back — the full user
  // fragment is not needed here.
  const payload = {
    operationName: "Login",
    variables: {
      appInformation: {
        platform: "web",
        version: "7.12.0-web.2141",
        installId: "F215B34567B35AC815329A53A2B696E5",
      },
      username: username,
      password: password,
    },
    query:
      "mutation Login($appInformation: AppInformation!, $username: String!, $password: String!) { loginUser(appInformation: $appInformation, username: $username, password: $password) { status message token failureId user { id fullName firstName __typename } __typename }}",
  };

  let res;
  try {
    res = await fetch(upstream, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    return json({ error: "upstream_error", message: "Could not reach SYSTM." }, 502);
  }

  let j = null;
  try {
    j = await res.json();
  } catch (e) {
    return json({ error: "upstream_error", message: "SYSTM returned something unexpected." }, 502);
  }

  // SYSTM returns HTTP 200 even for a bad login, with an error marker in
  // the body, so check the body rather than the status.
  const text = JSON.stringify(j || {});
  if (text.indexOf("login.badUserOrPassword") !== -1) {
    return json({ error: "bad_credentials", message: "That SYSTM email or password was not accepted. Check them and try again." }, 401);
  }
  if (j && Array.isArray(j.errors) && j.errors.length) {
    return json({ error: "upstream_error", message: "SYSTM returned an error: " + String(j.errors[0].message || "unknown error") }, 502);
  }
  const login = j && j.data && j.data.loginUser;
  const token = login && login.token;
  if (!token) {
    return json({ error: "upstream_error", message: "SYSTM did not return a token." }, 502);
  }
  const name = login.user && (login.user.fullName || login.user.firstName);
  return json({ token: token, name: name || null });
}

/**
 * Fetches workouts from SYSTM with the caller's Bearer token. The GraphQL
 * query strings are fixed server-side (from suffersync); the caller
 * supplies only the operation and its variables.
 *
 * @param {Request} request - The incoming request (for the Authorization header).
 * @param {string} upstream - SYSTM's GraphQL endpoint.
 * @param {Object} body - {operation: "plans"|"workout", startDate, endDate, id}.
 * @returns {Promise<Response>} SYSTM's data, or a plain-words error.
 */
async function library(request, upstream, body) {
  const authHeader = request.headers.get("Authorization") || "";
  if (!authHeader.toLowerCase().startsWith("bearer ") || authHeader.length < 10) {
    return json({ error: "bad_request", message: "Connect Wahoo first — a SYSTM token is needed to pull the library." }, 401);
  }

  const operation = body.operation;
  let payload = null;

  if (operation === "plans") {
    // The plan calendar (GetUserPlansRange), from suffersync. Returns the
    // workouts in the rider's SYSTM training plan for the date range.
    const startDate = String(body.startDate || "");
    const endDate = String(body.endDate || "");
    if (!startDate || !endDate) {
      return json({ error: "bad_request", message: "Send a startDate and endDate for the plan range." }, 400);
    }
    payload = {
      operationName: "GetUserPlansRange",
      variables: {
        startDate: startDate + "T00:00:00.000Z",
        endDate: endDate + "T23:59:59.999Z",
        queryParams: { limit: 1000 },
      },
      query:
        "query GetUserPlansRange($startDate: Date, $endDate: Date, $queryParams: QueryParams) { userPlan(startDate: $startDate, endDate: $endDate, queryParams: $queryParams) { ...UserPlanItem_fragment __typename }}fragment UserPlanItem_fragment on UserPlanItem { day plannedDate rank agendaId status type appliedTimeZone completionData { name date activityId durationSeconds style deleted __typename } prospects { type name compatibility description style intensity { master nm ac map ftp __typename } trainerSetting { mode level __typename } plannedDuration durationType metrics { ratings { nm ac map ftp __typename } __typename } contentId workoutId notes fourDPWorkoutGraph { time value type __typename } __typename } plan { id name color deleted durationDays startDate endDate addons level subcategory weakness description category grouping option uniqueToPlan type progression planDescription volume __typename } __typename}",
    };
  } else if (operation === "workout") {
    // One workout's details (GetWorkouts), from suffersync.
    const id = String(body.id || "").trim();
    if (!id) {
      return json({ error: "bad_request", message: "Send the workout id." }, 400);
    }
    payload = {
      operationName: "GetWorkouts",
      variables: { id: id },
      query:
        "query GetWorkouts($id: ID) {workouts(id: $id) { id sortOrder sport stampImage bannerImage bestFor equipment { name description thumbnail __typename } details shortDescription level durationSeconds name triggers featuredRaces { name thumbnail darkBackgroundThumbnail __typename } metrics { intensityFactor tss ratings { nm ac map ftp __typename } __typename } brand nonAppWorkout notes tags imperatives { userSettings { birthday gender weight __typename } __typename } __typename}}",
    };
  } else {
    return json({ error: "bad_request", message: "Unknown Wahoo library operation." }, 400);
  }

  let res;
  try {
    res = await fetch(upstream, {
      method: "POST",
      headers: {
        Authorization: authHeader,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    return json({ error: "upstream_error", message: "Could not reach SYSTM." }, 502);
  }

  let j = null;
  try {
    j = await res.json();
  } catch (e) {
    return json({ error: "upstream_error", message: "SYSTM returned something unexpected." }, 502);
  }
  if (j && Array.isArray(j.errors) && j.errors.length) {
    return json({ error: "upstream_error", message: "SYSTM returned an error: " + String(j.errors[0].message || "unknown error") }, 502);
  }
  if (!j || !j.data) {
    return json({ error: "upstream_error", message: "SYSTM returned no data." }, 502);
  }
  return json({ data: j.data });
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
