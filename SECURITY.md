# Security policy

## What this app touches

- **Xert** — your training, workouts, activities, calendar and plan, through
  your own My App (OAuth + PKCE, public client, no secret). Tokens live
  only in your own browser. The app can also change things in Xert (create
  or adapt a plan, replace a workout, override today's targets, send a
  workout to Garmin / Wahoo / Zwift), but only after a preview and your
  confirmation — never automatically.
- **Intervals.icu** — wellness (HRV, resting HR, sleep) and activities,
  read-only. In direct mode your browser calls Intervals.icu with Basic
  auth using the athlete ID + API key you entered in Settings. On the
  Cloudflare deployment a Worker holds the key as a secret and the browser
  never sees it.
- **Wahoo / SYSTM rides** — a list you paste in Settings. It lives only in
  your browser.

## What is NOT stored anywhere

There is no backend and no database. No server stores your tokens, your
Intervals.icu key, your Wahoo list, or your training data. The hosted copy
is static files plus the Intervals.icu proxy Function. The proxy only
forwards the two read endpoints the dashboard uses, only accepts GET, and
sets no CORS headers, so only pages on the same origin can call it.

## Reporting a vulnerability

If you find a security issue, please report it privately rather than
opening a public issue: email the maintainer (see the repository owner) with
a description and, if you can, steps to reproduce. Please do not include
anyone's tokens or API keys in the report. We will acknowledge it, fix it,
and credit you if you like.

## Revoking access

- **Xert:** Integrations → Connected Apps → disconnect this app, or
  Integrations → My App → delete the app. That stops it at once.
- **Intervals.icu:** regenerate the API key on your Intervals.icu account
  page. In direct mode, also clear it in the app's Settings. On the
  Cloudflare deployment, replace the `INTERVALS_ICU_API_KEY` Worker secret
  (`wrangler pages secret put INTERVALS_ICU_API_KEY`).

## What never belongs in this repo

Never commit a token, API key, secret, password, or credential — not in
code, not in a config file, not in an issue or a pull request. The one
exception is the Xert Client ID (`xa_…`): it is a public client ID by
design (OAuth + PKCE, no secret) and it can only connect the account that
owns that My App. If you ever paste a real secret by accident, rotate it
immediately (revoke/regenerate it at the provider) and tell the maintainer
so the commit can be purged from history.
