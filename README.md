# Xert Training Dashboard

A web app for one rider's Xert data. Log in and immediately see what was
prescribed, what you've done, and where you are — weekly and rolling
30-day buckets, today's prescription with a matching Wahoo ride, your
program in plain English, and an HRV watch that suggests backing off when
you're run down. It can also change things in Xert (adjust the plan,
replace a workout, send a workout to Garmin / Wahoo / Zwift), but only with
a preview and your confirmation first. Nothing is ever auto-adjusted.

## Features

- **Buckets + Today** — one card under the Freshness strip: the buckets
  triangle (stacked concentric rings — Low outer, High middle, Peak inner —
  for the day, its week and the 30 days leading up to it) and today's
  prescription with a matching Wahoo ride. A **Sick today** button marks
  sick days, with a "Sick from" date so past days can be marked too. A
  date picker above the buckets lets you view any of the last 90 days.
  The third bucket is a rolling 30 days, not a calendar month — a calendar
  month resets on the 1st, so the first week of every month looks empty.
  Each bucket shows its date range, and an empty bucket says why in one
  short line ("No rides yet this week.", "Sick — no rides this week.").

Sick days are written into your platforms, not kept in the dashboard: each
day gets a SICK calendar event in Intervals.icu (plus "Sick" in that day's
wellness comment) and today is marked unavailable in Xert with its targets
set to 0. Count the SICK events for days sick in a year, or exclude SICK
dates from training. The dashboard keeps only a local mirror of the dates
so the badge shows. Every write asks you to confirm first; Xert takes
today or later only, so past days are recorded in Intervals.icu only.
- **Fitness & form** — two lines for the last 12 weeks: threshold power
  (left watts axis) and weekly XSS (right XSS axis), plus a visual of your
  fitness signature (TP, HIE, PP, LTP) and your breakthrough count. The TP
  line is built from TP values the dashboard records each time it loads
  (Xert gives the current signature, not a history), so it fills in over
  time.
- **Training calendar** — a monthly heatmap (shade = XSS that day).
- **HRV watch** — overnight HRV, resting heart rate and sleep from
  Intervals.icu, compared with your own baseline. Green means train as
  planned, yellow means ease off, red means rest. On yellow or red it says
  so plainly and proposes an easier swap — it never changes the plan itself.
- **Intervals** — Fitness (CTL), Fatigue (ATL), Form (TSB), ramp rate,
  sleep, resting HR and SpO2 from Intervals.icu wellness, plus a daily eFTP
  line for the last 12 weeks. Only shown when Intervals.icu is connected.
- **Program, in plain English** — which plan is active, how far through it
  you are, threshold power, this week's XSS, your last breakthrough.
- **Program optimizer** — previews a Forecast AI **Event** program for each race you
  list in Settings and recommends the one that best improves everything, not
  just one race. It only previews; creating a program asks you to confirm
  first. Your races live only in your browser (localStorage) — the repo
  ships with none, and no race is ever written into the code. A "Hours per
  week" lever (default 10) sets the Max Weekly Hours for the frontier line,
  which reads Xert's Estimated Frontier for each race date and says in plain
  words what power gain Xert rates as achievable by then — the race itself
  is judged by the Event preview, not by the wattage gain.
- **Change actions, each previewed and confirmed** — override today's XSS
  targets, replace today's workout (or make it a Magic Buckets day), send a
  workout to Garmin / Wahoo / Zwift, adapt or create a plan.
- **Analysis page** — a third view (`#analysis`), kept off the main
  dashboard: best power at 5 / 10 / 20 / 60 minutes modeled from the Xert
  signature (P(t) = TP + HIE ÷ t, with W/kg from the Xert profile weight),
  observed best efforts (the best single effort Intervals.icu's power
  model found in each ride — icu_pm_ftp_watts over icu_pm_ftp_secs, top 5
  by watts, with the FTP UP flag on rides that raised the rolling FTP),
  riding totals for this week, the last 28 days and all time, record
  rides (longest and furthest), and the path to the 2024 peak (live CTL /
  eFTP against peak CTL 131 and peak eFTP 254, plus the Dec 3 frontier
  projections for 5-minute power, labelled as projections). True bests
  over set durations need each ride's power stream, which the dashboard
  doesn't fetch. The Intervals activity history loads lazily, only when
  the page is opened.

## Architecture

Single page (HTML + CSS + JavaScript). No build step, no npm packages, no
frameworks, no backend, no database. There is **no server that stores user
data** — everything is read live in your own browser:

- **Xert** — the app signs you in with OAuth 2.0 + PKCE (your own My App,
  a public client, no secret). Tokens live only in your browser
  (localStorage). Only the `/oauth/v2/` endpoints are called.
- **Intervals.icu** — two modes, both read-only (wellness + activities):
  - *Direct mode (default):* the browser calls Intervals.icu with Basic
    auth, using the athlete ID + API key you enter in Settings. This is how
    the public repo works out of the box, with no deployment.
  - *Proxy mode:* when the app is deployed on Cloudflare, a same-origin
    Worker (`functions/api/intervals`) holds the API key as a secret and
    adds the Authorization header server-side. You can also enter a key in
    Settings — the proxy prefers it over the secret. The app detects the
    proxy automatically at startup.
- **Garmin** — blood oxygen (SpO2) only, read-only, through a
  same-origin Worker (`functions/api/garmin`). Garmin's Personal API
  sends no CORS headers, so the browser cannot call it at all — there
  is no direct mode. The Worker exchanges your Personal API key for a
  short-lived JWT and returns only the SpO2 series for the last 7 days.
  Enter the key in Settings (it stays in your browser), or hold it as a
  `GARMIN_API_KEY` Worker secret. The app detects the proxy
  automatically at startup; without it there is no SpO2 card.
- **Wahoo / SYSTM rides** — connect SYSTM in Settings (sign in with your
  SYSTM email and password) and press **Refresh library** to pull the
  workouts from your SYSTM training plan. Or upload the
  community Excel list in Settings — no SYSTM token needed. The manual
  paste box is still there as a fallback for rides the API does not return.
  The list lives only in your browser (and in KV on a deployment that has
  the settings store).

## Run it locally (nothing to install)

```sh
python3 serve.py
```

Then open <http://localhost:8000> and click **Connect to Xert**. Sign in to
Xert, approve, and the dashboard loads your data.

(Or `python3 -m http.server 8000` — the `callback` file handles the
sign-in return.)

### Connect the rest

- **Intervals.icu** (HRV watch): in Settings, enter your athlete
  ID and API key (from your Intervals.icu account page). Stored in your
  browser. In proxy mode the key is optional — the Worker holds one as a
  secret, and a key entered here overrides it.
- **Garmin** (SpO2 card): in Settings, enter your Personal API key
  (Garmin Connect → Settings → Personal API Key, 1-year expiry). Stored
  in your browser. SpO2 needs the Cloudflare proxy — on localhost there
  is no card. In proxy mode the key is optional — the Worker holds one
  as a secret, and a key entered here overrides it.
- **Wahoo / SYSTM rides**: in Settings, connect SYSTM (email + password)
  and press **Refresh library** to pull the
  workouts from your SYSTM training plan. You can also upload the community
  Excel list (the Wahoo forum's "SYSTM List of Cycling Workouts",
  https://wahoox.forum.wahoofitness.com/t/systm-list-of-cycling-workouts/17492)
  in Settings — it is parsed in your browser, no SYSTM token needed. The
  manual paste box is still there as a fallback — one line per ride: name,
  duration, focus. Don't paste the whole ~352-workout catalogue; the short
  list is all the dashboard needs to pick an undone ride that fits each
  day's prescription.

  The library is pulled through SYSTM's undocumented GraphQL API
  (`https://api.thesufferfest.com/graphql`) via the same-origin Worker
  proxy (`functions/api/wahoo`); the official Wahoo Cloud API does not
  expose the SYSTM workout library, so it is not used for this. Your SYSTM
  login is saved in the browser (and synced to the settings store on a
  Cloudflare deployment, like the other Settings). The credentials are
  exchanged for a token server-side and never logged or stored there.

### If sign-in fails with `invalid_scope`

Your My App preset doesn't allow `plan:write` / `devices:write` yet. In
Xert: Integrations → My App → My App Info → choose the fuller **"What it
may do"** preset, then disconnect and connect again.

## For other riders

This repo is public so any rider can use it with their own Xert data.
Nothing is shared — each rider connects their own accounts, and no data is
stored on any server.

1. Clone or download this repo.
2. Create your own My App on Xert: Integrations → My App. Copy your
   Client ID (it starts with `xa_`).
3. In `index.html`, replace the `CLIENT_ID` value (marked in the Config
   section at the top of the script) with your own Client ID. Your My App
   only connects your account — nobody else's.
4. Run it locally (`python3 serve.py`, open <http://localhost:8000>) or
   deploy it to Cloudflare Pages (below, using your own domain and your own
   Client ID).
5. In Settings, enter your own Intervals.icu athlete ID + API key, your own Garmin Personal API key (for SpO2), and
   paste your own Wahoo ride list. Each is stored only in your browser.
6. If you deploy it on Cloudflare and want the key kept server-side, set
   your own `INTERVALS_ICU_API_KEY` Worker secret (below) — the app will
   detect the proxy and use it automatically.

## Security model

- **Settings are stored in your browser (localStorage) by default.** On a
  Cloudflare deployment with the KV binding, they are also synced to
  Cloudflare KV keyed to your Access email. See "Settings storage" below.
- **No server-stored data except the optional settings sync.** Tokens, the
  Intervals.icu key, the Garmin key and the Wahoo list live in the rider's own browser by
  default. The hosted copy is static files plus the Intervals.icu and Garmin
  proxy Functions and the settings store Function.
- **Xert tokens are never stored in KV.** Xert OAuth tokens stay in browser
  localStorage (per-device OAuth, as they should). The Intervals.icu key,
  the Garmin key, the Wahoo SYSTM login and the Wahoo token ARE synced to
  KV (your own KV, keyed to your Access email) so they follow you across
  devices, like the rest of Settings.
- **Xert Client ID is a public client ID.** It is in the code by design
  (OAuth + PKCE, no secret). It can only connect the account that owns that
  My App — it cannot connect anyone else's Xert account.
- **Intervals.icu key** is a long-lived credential that gives full access
  to that Intervals.icu account. Keep it in your own browser (and your own
  KV) only. On the Cloudflare deployment it can also be held as an
  encrypted Worker secret instead — the proxy prefers a key entered in
  Settings over the secret.
- **Garmin Personal API key** is a long-lived credential for your Garmin
  account. Same rule: your browser (and your own KV) only, or held as an
  encrypted Worker secret (`GARMIN_API_KEY`) instead — the proxy prefers
  a key entered in Settings over the secret. The dashboard only ever
  asks Garmin for the last 7 days of daily summaries, and only the SpO2
  numbers come back.
- **The proxy is not an open proxy.** It only forwards the two read
  endpoints the dashboard uses (`athlete/{id}/wellness`,
  `athlete/{id}/activities`), only accepts GET, and sets no CORS headers,
  so only pages on the same origin can call it.
- **No change is ever automatic.** Every write to Xert (create/adapt a
  plan, replace a workout, override today's targets, send a workout) runs a
  preview first and asks you to confirm.
- **Revoking access:** disconnect the app in Xert (Integrations →
  Connected Apps) or delete it on the My App page; regenerate the
  Intervals.icu API key on your Intervals.icu account page. See
  [SECURITY.md](SECURITY.md).

## Settings storage

Settings are stored in your browser (localStorage) by default. On a
Cloudflare deployment with the KV binding, they are also synced to
Cloudflare KV keyed to your Access email.

Two modes, by design:

- **Local mode (the default).** Settings live in the browser
  (localStorage) only. That is all this repo needs — it works out of the
  box with zero Cloudflare setup: no KV namespace, no binding, no Worker
  secret. When the settings endpoint (`/api/settings`) is unavailable, the
  app silently continues on localStorage. KV is never required.
- **Synced mode (a Cloudflare deployment with the KV binding).** Settings
  are also synced to Cloudflare KV, in addition to localStorage, so they
  survive reloads and follow the rider across devices. The browser copy
  remains the working copy; KV is the cross-device copy. A failed settings
  fetch or save never breaks the localStorage path.

What is synced: races, the Wahoo ride list, the list of Wahoo rides marked
done, the Intervals.icu athlete ID and API key, the Garmin Personal API key,
the Wahoo SYSTM email and password, the Wahoo SYSTM token, and
the theme. What is **never** synced: Xert OAuth tokens.

Settings shows a short sync status line, so a failed sync is visible
instead of silent. Sync only works on the Access-protected custom domain
(the function keys settings to the Access-authenticated rider); opening
the dashboard at the public `pages.dev` URL saves on that device only.

To enable the synced mode on a Cloudflare deployment, create a KV
namespace and bind it to the Pages project (both the dashboard binding and
`wrangler.toml`):

```sh
# Create the namespace (note the id it prints)
wrangler kv namespace create xert-training-dashboard-settings

# Bind it in wrangler.toml
# [[kv_namespaces]]
# binding = "SETTINGS_KV"
# id = "<the namespace id>"
```

Then set the same binding in the Cloudflare dashboard (Workers & Pages →
your Pages project → Settings → Bindings → Add binding → KV namespace →
variable name `SETTINGS_KV`) and redeploy. The dashboard binding is the
one the live site uses.

## Deploy it on Cloudflare (personal instance)

The personal instance runs on Cloudflare Pages at
**https://myxert.logixforgeai.com**, behind a Cloudflare Access login
(only Peter can open it), with the Intervals.icu key in a Worker secret.

### 1. Deploy to Pages

```sh
# from this directory (install wrangler first: npm install -g wrangler)
wrangler login
wrangler pages deploy . --project-name xert-training-dashboard
```

Or connect this repo in the Cloudflare dashboard (Workers & Pages → Create
→ Pages → Connect to Git) and let Pages deploy on every push to `main`.
No build command, no output directory beyond the repository root.

### 2. Attach the custom domain

```sh
wrangler pages domain add myxert.logixforgeai.com --project-name xert-training-dashboard
```

Or in the dashboard: Workers & Pages → xert-training-dashboard → Custom
domains → Set up a custom domain → `myxert.logixforgeai.com`.

DNS: LogixForgeAI.com must point the `myxert` subdomain at this Pages
project. If the domain's DNS is on Cloudflare, Pages adds the record for
you; otherwise add a CNAME for `myxert` pointing at
`xert-training-dashboard.pages.dev`.

### 3. Tell Xert about the hosted redirect

The app builds its OAuth redirect URI from `location.origin + "/callback"`,
so for the hosted copy it is:

```
https://myxert.logixforgeai.com/callback
```

Add **exactly that** as a Redirect in Xert → Integrations → My App → My
App Info, in addition to the localhost ones (`http://localhost/callback`
and `http://127.0.0.1/callback`). Without it, sign-in on the hosted copy
fails with a redirect mismatch. (Xert allows the browser to call the API
from registered web origins, so the hosted origin works once the redirect
is registered.)

### 4. Set the Worker secrets (optional)

The proxy (`functions/api/intervals`) reads the key from the
`INTERVALS_ICU_API_KEY` secret. This is optional — you can instead enter
the key in Settings (stored in your browser), and the proxy prefers it
over the secret. Set the secret yourself if you want the key kept
server-side — never paste the key in chat, in a file, or in git. Type it
at the prompt when asked:

```sh
wrangler pages secret put INTERVALS_ICU_API_KEY --project-name xert-training-dashboard
```

The Garmin proxy (`functions/api/garmin`) works the same way with a
`GARMIN_API_KEY` secret:

```sh
wrangler pages secret put GARMIN_API_KEY --project-name xert-training-dashboard
```

Or in the dashboard: Workers & Pages → xert-training-dashboard →
Settings → Environment variables → Add variable → name
`INTERVALS_ICU_API_KEY`, value your key, type **Secret (encrypt)**.

After you add or change the secret, redeploy the project — Pages binds
secrets at deploy time, so the running Worker does not see a secret added
after its deployment. Pushing any commit to `main` triggers an automatic
redeploy (the project is connected to GitHub), or use Retry deployment on
the latest deployment in the dashboard.

Without the secret the proxy answers 503 unless a key is entered in
Settings, which the proxy then uses. With the secret set, the app detects
the proxy at startup and uses the secret unless a key is entered in
Settings, which takes precedence. The same applies to the Garmin proxy
and its `GARMIN_API_KEY` secret.

### 5. Lock it behind Cloudflare Access

Cloudflare Access is configured in the Cloudflare dashboard, not in code
(Zero Trust, free for up to 50 users):

1. Zero Trust → Access → Applications → Add an application → Self-hosted.
2. Application domain: `myxert.logixforgeai.com`.
3. Add a policy that allows only your email (e.g. Allow → Emails → your
   email address), and save.
4. Open `https://myxert.logixforgeai.com` — Cloudflare asks you to sign in
   (one-time code to your email) before the page loads. That login is
   separate from the Xert sign-in inside the app.

## Development

- No build step. Edit `index.html` and refresh. Run `python3 serve.py`
  and open <http://localhost:8000>.
- Code style: plain JavaScript (ES2019, no frameworks), JSDoc on every
  function, plain-words error messages, `esc()` for anything rendered with
  `innerHTML`. See [CONTRIBUTING.md](CONTRIBUTING.md).
- Never put a token, key, secret or password in the code, in a commit, or
  in a pull request. The Xert Client ID is the one exception — it is a
  public client ID by design.

## License

MIT — see [LICENSE](LICENSE).
