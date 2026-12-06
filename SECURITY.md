# Security

Burst or Not is a static web page on GitHub Pages:
https://building-with-ai-f26.github.io/at3686-build1/app/

## What the app stores

**No personal data.** There is no sign-in. The only server-side storage is one small Supabase project for the community features and the AI brief's cache (both described below).

- The Burst Index is computed in the visitor's browser from public Polymarket and OpenRouter data.
- The Capitol Hill summary is a static JSON file (`docs/data/`) that holds aggregates only, with no names or individual trades.
- Member searches and the watchlist's "Who traded it?" go straight from the visitor's browser to Bargo, and the results are shown but never saved.
- The watchlist is saved only in the visitor's own browser (`localStorage`): a list of ticker symbols, nothing personal. It's never sent to a server; the PostHog `watchlist_changed` event includes the ticker symbols (public, not personal data).
- PostHog collects anonymous usage analytics: pageviews, clicks, session replays, and the custom events listed in `AGENTS.md`.
- The AI brief sends **numbers only** (scores and figures already on the page) to our `explain` function; nothing about the visitor is sent or stored.

## Secrets

- **`BARGO_API_KEY`** lives only in GitHub Actions secrets (repo Settings → Secrets and variables → Actions). Only the daily workflow reads it, as an environment variable. It is never in the code, the logs, or the page. Locally it goes in `.env`.
- **`.env` is gitignored** (see `.gitignore`) and has never been committed. `.env.example` holds placeholders only.
- **The PostHog `phc_` project token in `docs/posthog.js` is not a secret.** It is a public, write-only client token by design. It can only send events to our project and cannot read any data. PostHog personal API keys (`phx_`) must never be committed.
- **Check for secrets:** `bash scripts/check-secrets.sh` scans the current files and the full git history. It uses gitleaks if installed, plus a built-in pattern search, and ends with a one-line result.

## How the pages handle data

- **Third-party data is rendered as text, not HTML.** Every name, question, and amount from Polymarket, OpenRouter, and Bargo is either escaped with `escapeHtml` before it reaches the page or set with `textContent`, so it can't run as code. API numbers are converted to numbers first.
- **Content-Security-Policy:** both pages carry a CSP `<meta>` tag. It allows only our own scripts and PostHog's and blocks inline scripts. The app can connect only to Polymarket, OpenRouter (public price list), Bargo, our Supabase project, and PostHog. The browser never calls an AI model directly.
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

- **One AI call, on the server only:** the daily brief ("Why is it [score]?") is written by an AI model through OpenRouter, called from the `explain` Supabase Edge Function with a secret key (see **AI brief** below). The browser itself only reads OpenRouter's public model price list (`/api/v1/models`), which needs no key.
- **Client-side courtesy throttles:** "Refresh signals" has a 30-second cooldown after each refresh. Member search is debounced (500 ms), skips a repeat of the search already on screen, answers repeat queries from memory for the visit, and allows at most 10 live Bargo searches per browser session. Hitting a limit sends a PostHog event (`refresh_cooldown_hit`, `search_limit_hit`).
- **These are not a security boundary.** They run in the visitor's browser and only protect the free quotas of Polymarket, OpenRouter, and Bargo from accidental overuse; anyone can bypass them (for example, by opening a new session). Bargo enforces its own per-network limits. The server-side limits (HTTP 429) are in the `community` and `explain` Edge Functions below.

## Community features (Supabase)

Watch counts ("N people are watching NVDA", "Most watched this week") and the daily "Burst or Not?" crowd vote use one small Supabase backend. They're behind a kill switch (`enabled` in `docs/app/config.js`).

**What's stored (no personal data):**

| Table | Columns | Kept for |
|---|---|---|
| `watches` | random visitor ID, ticker, last seen | 90 days without a visit |
| `votes` | New York date, random visitor ID, choice (burst/not) | visitor ID cleared after 7 days; daily totals kept |
| `rate_limits` | bucket (visitor ID, or the IP **hashed with a secret salt**), time window, count | 1 day |

The visitor ID is a random UUID made in the visitor's browser and kept in its `localStorage`. There are no names, emails, accounts, or raw IP addresses. A daily database job (pg_cron) does the deletions.

**Row Level Security:** on for every table, with **no policies** for the public (anon) or signed-in roles, and the default table grants revoked. The public key can't read or write any table. It can call only three read functions that return **aggregates**, with small numbers withheld on the server: watch counts appear only for tickers with **3+ watchers**, and the vote's Burst share only with **5+ votes** today (a voter sees today's result right after voting).

**Writes only on the server:** the browser never writes to the database. All writes go through the `community` Edge Function, which accepts only requests from our site's origins and checks that:
- the visitor ID is a valid random UUID;
- every ticker is in the 27-stock AI universe (anything else is rejected);
- there's one vote per visitor per day (enforced by a database key, so a second vote is refused).

**Rate limiting (HTTP 429 with `Retry-After`):**

| Limit | Value |
|---|---|
| All requests per IP | 600 per hour (high because a class shares one campus IP) |
| Watchlist syncs per visitor | 20 per hour |
| Vote attempts per visitor | 3 per day |
| Votes per IP | 300 per day |

Limits are counted before input checks, so invalid requests count too. `bash scripts/test-rate-limit.sh visitor|ip` demonstrates them.

**Keys:**

| Key | Public or secret | Where it lives |
|---|---|---|
| Project URL | Public | `docs/app/config.js` |
| anon / publishable key | Public by design: it can only call the read functions, and RLS blocks the tables | `docs/app/config.js` |
| service role / secret key | **Secret** | Only inside Supabase (injected into the Edge Function). Never in the page, the repo, or GitHub |
| `IP_HASH_SALT` | **Secret** | Supabase function secrets |
| Database password, CLI access token | **Secret** | The owner's password manager / laptop |

No GitHub Actions secrets are used. The weekly keep-alive reads a public aggregate with the public key and read-only permissions.

**Kill switch (rollback):** setting `enabled: false` in `docs/app/config.js` and merging hides every community feature and stops all requests to Supabase; the rest of the app is unaffected. If Supabase is unreachable or the project is paused, the community UI hides itself (fails closed). Steps: AGENTS.md → Rollback.

**Known limitation: repeat votes.** "One vote per visitor per day" is tied to the random visitor ID in the browser's storage, so someone who clears their browser storage (or uses a private window or another browser) can vote again. That's acceptable because the crowd vote is a **non-binding sentiment poll**: it's shown next to the index for context, it is **not part of the Burst Index**, and nothing depends on it. Preventing repeats properly would need sign-in or tracking people across sessions, which would mean collecting personal data, a worse trade-off for a classroom poll. The per-IP cap (300 votes/day) still stops automated ballot-stuffing from one network.

## AI brief (OpenRouter via Supabase)

"Why is it [score]?" is a 2–3 sentence summary under the Burst Index, written by an AI model, labeled "AI-written summary · not investment advice", and behind its own kill switch (`EXPLAIN.enabled` in `docs/app/config.js`).

**What's sent to the model: numbers only.** The browser sends today's 4 sub-scores, their raw figures, the index, the 30-day change, a method-change flag, and the biggest driver as one of 4 fixed IDs. The `explain` function **validates every value** (types, ranges, and that the scores and index match the raw figures within 1 point), computes the band itself, and builds the model's input text from those numbers. No free text from the visitor or any third party reaches the model, so there is nothing to inject a prompt through. Out-of-range or inconsistent input gets HTTP 400 before any AI call.

**Output check before anything is shown or cached** (the same 4 rules as the eval): every number must appear in the input (grounded), the right driver must be named, at most 3 sentences and 420 characters with no formatting, and no advice or prediction words (buy, sell, invest, should, will, predict, crash, …). A brief that fails is not shown (the box stays hidden). The page sets the brief with `textContent`, never as HTML.

**The key:**

| Key | Public or secret | Where it lives |
|---|---|---|
| `OPENROUTER_API_KEY` | **Secret** | Supabase function secrets only (set by the owner with `read -s`, so it never appears on screen, in shell history, or in chat). Never in the page, the repo, GitHub, or the logs: the function logs short error codes only |

- **Spend cap:** the key has a **$5 credit limit** set on OpenRouter, so the most it can ever cost is $5, whatever happens. It **expires in early January 2027**; after that the function returns an error and the brief hides itself (the rest of the app is unaffected). To keep it running, create a new capped key and set it again (AGENTS.md).
- **Cost per brief:** about **$0.00013** (Claude Haiku 5.5 via OpenRouter, about 660 tokens in and 120 out; measured in the eval).

**One brief per day per set of numbers:** briefs are cached in the `ai_briefs` table, keyed by the New York date and a SHA-256 hash of the prompt version, model, and input numbers. Visitors with the same numbers get the cached brief without a new AI call. Rejected briefs are cached too, so they aren't retried all day. Row Level Security is on with no policies and table grants revoked: only the function (service role) can read or write it. Rows are deleted after 30 days.

**Rate limiting (HTTP 429 with `Retry-After`):**

| Limit | Value |
|---|---|
| All requests per IP | 120 per hour (counted before input checks) |
| New briefs (AI calls) per IP | 20 per day |
| New briefs site-wide | 60 per day (caps spend at about $0.01 a day) |

Cached briefs don't count toward the AI-call limits. `bash scripts/test-rate-limit.sh explain` demonstrates the per-IP limit using invalid requests (no AI calls).

**Fallback model:** if the pinned model returns nothing, the function tries once with `openai/gpt-4.1-mini` (about $0.0004 per brief); it still counts as one new brief toward the limits.

**Kill switch (rollback):** `enabled: false` in `EXPLAIN` (`docs/app/config.js`) hides the brief and stops all requests to the function; the community features and the rest of the app are unaffected. If the function fails, times out, or returns 429, the brief hides itself (fails closed). Steps: AGENTS.md → AI brief.

## Known risks and fallbacks

| Risk | What happens | Fallback |
|---|---|---|
| Polymarket or OpenRouter is down or changes its API | That signal's card shows "Unavailable" | The index uses the remaining signals, and past days are compared like-for-like, so there is no fake jump |
| Bargo is down, over quota, or changes its API | The daily job fails | The last good summary stays live; the job never overwrites it with empty data |
| Some networks block or can't reach `bargo.ai` (seen on a shared Wi-Fi) | Member search says "Couldn't reach Bargo" | The rest of the app, including the Congress summary, still works. Try another network |
| Bargo's free search limit is per network address | Everyone on the same Wi-Fi shares about 10 searches a day | A clear "used today's free lookups" message |
| Supabase down, or the free project paused after 7 idle days | Community features can't load | The community UI hides itself; the rest of the app works. The weekly keep-alive prevents pausing; the kill switch removes the features entirely |
| OpenRouter key expires (early Jan 2027), runs out of its $5 credit, or the model is unavailable | The function can't write new briefs | The brief hides itself; the rest of the app works. Rotate the key (AGENTS.md) or turn the brief off |
| The AI writes something wrong or advice-like | A misleading summary | The output check rejects ungrounded numbers, a missing driver, long text, and advice/prediction words before anything is shown; the label says "AI-written summary · not investment advice"; the eval (`scripts/eval-brief.mjs`) is re-run after every prompt change |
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
| Dec 6, 2026 | **AI brief (`explain` function), live** | A foreign origin gets 403, bad or inconsistent input 400, GET 405, and out-of-range input (eval case A2) is refused before any AI call. Eval: 10/10 on prompt v3 (`docs/build5/brief-eval-v3.md`). Kill switch off: 0 requests to the function. Function unreachable or 429: the brief hides, no console errors. `OPENROUTER_API_KEY` set as a Supabase secret only; `check-secrets.sh`: no secrets found. |
| Nov 26, 2026 | **Trade-size filter data** (new aggregate file) | The first version included tickers and amounts, which in the $250K+ view (1 trade) came close to rebuilding a single trade record. **Fixed** before merge: filtered views hold buy/sell counts only. |

## Reporting a problem

Open a GitHub issue that says a security problem exists, but don't include the details or any key. The owner will follow up privately.
