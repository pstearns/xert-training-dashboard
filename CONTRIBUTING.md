# Contributing

Thanks for helping with the Xert Training Dashboard. This is a small,
single-page app on purpose — please keep it that way.

## Running it locally

```sh
python3 serve.py
```

Then open <http://localhost:8000> and click **Connect to Xert**. You need
your own Xert My App (Integrations → My App) and its Client ID — put it in
the `CLIENT_ID` constant at the top of the script in `index.html` (see
README.md, "For other riders"). No build step, no packages to install.

## Code style

- **Plain JavaScript (ES2019), no frameworks, no build step.** One file,
  `index.html`. Keep it readable over clever.
- **JSDoc on every function** — purpose, `@param`, `@returns`, and the why
  where it isn't obvious. If you add a function, document it the same way.
- **Plain-words errors.** API failures are translated into messages a rider
  can act on (see `plainApiError` / `plainTokenError`). Never show a raw
  stack trace or an error code with no explanation.
- **Escape user-controlled values.** Anything from Xert, Intervals.icu or
  the rider's own input that is rendered with `innerHTML` goes through
  `esc()`. Use `textContent` where you can.
- **Preview before every change.** Any write to Xert must run a preview
  first and go through `showConfirm`. Nothing is ever auto-adjusted.
- **Dates are local days** (YYYY-MM-DD); weeks start on Monday. XSS is
  always split Low / High / Peak.
- **Design:** ink-navy-on-paper, IBM Plex Sans/Mono, no gradients, clean
  and restrained. No AI slop — no purple gradients, no emoji, no hype copy.

## Commits

- One logical change per commit, imperative mood, conventional prefix:
  `feat:`, `fix:`, `docs:`, `chore:`, `refactor:`.
  Example: `feat: add monthly bucket heatmap`.
- Keep the history clean — no "wip", no "fix typo" chains. Squash before
  opening a pull request if you need to.

## Pull requests

- Describe what changed and why, and how you tested it (at minimum: the
  page loads, JS parses, sign-in flow still works locally).
- **Never include a token, API key, secret or password** in code, config,
  a test fixture, an issue or a pull request. The Xert Client ID is the
  one exception — it is a public client ID by design. If you paste a real
  secret by accident, rotate it immediately and say so in the PR.
- The Cloudflare Worker proxy (`functions/api/intervals`) must stay
  locked down: only the two read endpoints, only GET, no CORS headers, no
  key in logs or errors.

## License

Contributions are under the MIT License (see [LICENSE](LICENSE)).
