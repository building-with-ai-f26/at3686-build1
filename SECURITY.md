# Security

Burst or Not is a static web page on GitHub Pages:
https://building-with-ai-f26.github.io/at3686-build1/app/

## What the app stores

**No user data.** There is no sign-in, no database, and no AI model call.

- The Burst Index is computed in the visitor's browser from public Polymarket and OpenRouter data.
- The Capitol Hill summary is a static JSON file (`docs/data/`) that holds aggregates only, with no names or individual trades.
- Member searches and the watchlist's "Who traded it?" go straight from the visitor's browser to Bargo, and the results are shown but never saved.
- The watchlist is saved only in the visitor's own browser (`localStorage`): a list of ticker symbols, nothing personal. It's never sent to a server; the PostHog `watchlist_changed` event includes the ticker symbols (public, not personal data).
- PostHog collects anonymous usage analytics: pageviews, clicks, session replays, and the custom events listed in `AGENTS.md`.

If a crowd vote is added later, it will use Supabase with Row Level Security and server-side writes.

## Secrets

- **`BARGO_API_KEY`** lives only in GitHub Actions secrets (repo Settings → Secrets and variables → Actions). Only the daily workflow reads it, as an environment variable. It is never in the code, the logs, or the page. Locally it goes in `.env`.
- **`.env` is gitignored** (see `.gitignore`) and has never been committed. `.env.example` holds placeholders only.
- **The PostHog `phc_` project token in `docs/posthog.js` is not a secret.** It is a public, write-only client token by design. It can only send events to our project and cannot read any data. PostHog personal API keys (`phx_`) must never be committed.
- **Check for secrets:** `bash scripts/check-secrets.sh` scans the current files and the full git history. It uses gitleaks if installed, plus a built-in pattern search, and ends with a one-line result.

## How the pages handle data

- **Third-party data is rendered as text, not HTML.** Every name, question, and amount from Polymarket, OpenRouter, and Bargo is either escaped with `escapeHtml` before it reaches the page or set with `textContent`, so it can't run as code. API numbers are converted to numbers first.
- **Content-Security-Policy:** both pages carry a CSP `<meta>` tag. It allows only our own scripts and PostHog's and blocks inline scripts. The app can connect only to Polymarket, OpenRouter, Bargo, and PostHog.
- **Ticker input:** the watchlist accepts only tickers from the fixed 27-stock AI universe (`checkTicker`), whether typed, picked, loaded from a shared `?watch=` link, or read back from browser storage; anything else is dropped or rejected. Typed text is limited to 30 letters, numbers, or spaces.
- **Member search input:** 2–60 characters, letters plus spaces, periods, apostrophes, and hyphens only. It is checked before any request, including for shared `?member=` links.

## PostHog session replay

- Replays mask everything typed into inputs (`maskAllInputs: true`).
- A `before_send` hook removes `?member=…` from event and replay URLs, so PostHog never stores what people searched for.

## GitHub Actions

- The only workflow (`congress-trades.yml`) has no permissions by default. Its single job gets `contents: write`, the minimum it needs to commit the updated data. The repo's default token is read-only.
- Actions are pinned to exact commit SHAs, with the version in a comment.
- The workflow uses no third-party packages; the script has no dependencies.

## AI calls and rate limits

- **No AI model is called.** The app never sends anything to an AI model. OpenRouter is used only for its public model price list (`/api/v1/models`), which needs no key.
- **Client-side courtesy throttles:** "Refresh signals" has a 30-second cooldown after each refresh. Member search is debounced (500 ms), skips a repeat of the search already on screen, answers repeat queries from memory for the visit, and allows at most 10 live Bargo searches per browser session. Hitting a limit sends a PostHog event (`refresh_cooldown_hit`, `search_limit_hit`).
- **These are not a security boundary.** They run in the visitor's browser and only protect the free quotas of Polymarket, OpenRouter, and Bargo from accidental overuse; anyone can bypass them (for example, by opening a new session). Bargo enforces its own per-network limits. Server-side rate limiting (HTTP 429 responses) will come with any future backend.

## Known risks and fallbacks

| Risk | What happens | Fallback |
|---|---|---|
| Polymarket or OpenRouter is down or changes its API | That signal's card shows "Unavailable" | The index uses the remaining signals, and past days are compared like-for-like, so there is no fake jump |
| Bargo is down, over quota, or changes its API | The daily job fails | The last good summary stays live; the job never overwrites it with empty data |
| Some networks block or can't reach `bargo.ai` (seen on a shared Wi-Fi) | Member search says "Couldn't reach Bargo" | The rest of the app, including the Congress summary, still works. Try another network |
| Bargo's free search limit is per network address | Everyone on the same Wi-Fi shares about 10 searches a day | A clear "used today's free lookups" message |
| GitHub Pages can't send security headers | No clickjacking protection (`frame-ancestors`) | CSP is set by meta tag; the app has no sign-in or actions worth hijacking |
| The CSP allows inline styles | Needed for chart bar widths | Scripts stay strictly blocked |

## Audit results

| Date | What was checked | Result |
|---|---|---|
| Nov 23, 2026 | **Secret scan:** gitleaks 8.30.1 (official release, checksum verified) plus a pattern search (API keys, `sk-`, GitHub/AWS/Slack tokens, `phx_`, private keys, `BARGO_API_KEY` values, Bearer tokens, password/secret/token assignments) over the current files and the full git history | **No secrets found.** The only key-like string ever committed was the `sk-or-v1-replace-with-your-key` placeholder in `.env.example`. The PostHog `phc_` project token is expected and allowed. `.env` is ignored and was never committed. |
| Nov 30, 2026 | **Secret scan re-run:** `bash scripts/check-secrets.sh` (pattern search; gitleaks not installed on this run), current files + full git history (54 commits) | **No secrets found.** Same allowed `phc_` token only. |
| Nov 23, 2026 | **XSS test:** a fake Bargo search result with a hostile member name (`<img onerror>`, `<script>`, `<svg onload>` in the name, state, ticker, and amount) loaded in headless Chrome | **Rendered as plain text; nothing ran** (0 injected elements). Every third-party string is escaped or set with `textContent`. |
| Nov 23, 2026 | **PostHog privacy:** session-replay settings and what each event sends | Inputs were masked only by PostHog's default. **Fixed:** `maskAllInputs: true` is now explicit, and a `before_send` hook strips `?member=` from event URLs and replay page addresses. Verified: no event or replay contained `member=`. |
| Nov 24, 2026 | **PostHog replay on the live site** (app and Product Page) | Recording works on both pages, with inputs masked. A visible notice that sessions are recorded was added on Nov 27. |
| Nov 23, 2026 | **GitHub Actions permissions** | Write access was granted to the whole workflow, and actions used movable version tags. **Fixed:** the workflow defaults to no permissions, the one job gets only `contents: write`, and actions are pinned to commit SHAs (checkout v7.0.1, setup-node v7.1.0). The repo's default token is read-only. |
| Nov 23, 2026 | **Content-Security-Policy and input checks** | Neither page had a CSP, and member search had no length or character limit. **Fixed:** a CSP meta tag on both pages (no inline scripts; only our hosts), and search input limited to 2–60 letters (plus spaces, `. ' -`) before any request, including shared links. |
| Nov 26, 2026 | **Trade-size filter data** (new aggregate file) | The first version included tickers and amounts, which in the $250K+ view (1 trade) came close to rebuilding a single trade record. **Fixed** before merge: filtered views hold buy/sell counts only. |

## Reporting a problem

Open a GitHub issue that says a security problem exists, but don't include the details or any key. The owner will follow up privately.
