# AGENTS.md — Coding Agent Operating Manual

> Give this file to your coding agent and check that it is using these instructions. Keep the stack, commands, and ground rules current.

## 1. Project Overview
- **What this repo builds:** Burst or Not, a dashboard that shows a 0–100 AI froth score (Fearful → Frothy) built from Polymarket odds, OpenRouter model price trends, and two hand-entered signals (AI share of VC funding, tech valuation vs. the market).
- **Primary user & core workflow:** [See the living PRD in `docs/index.html`]
- **Tech stack:** One static page (`docs/app/index.html`): plain HTML, CSS, and JavaScript with no libraries or build step. It calls the public Polymarket and OpenRouter APIs directly from the browser, with no API keys. Published with the Product Page on GitHub Pages.
- **Live URLs:** app at https://building-with-ai-f26.github.io/at3686-build1/app/ · Product Page at https://building-with-ai-f26.github.io/at3686-build1/ (both deploy from `main` → `/docs` after each merge).

## 2. Project Structure
```
docs/app/index.html The app page: layout, dark theme, and Content-Security-Policy.
docs/app/main.js    The app's glue script (range tabs, refresh, cards, data table).
docs/posthog.js     PostHog snippet and settings, shared by both pages.
docs/theme.css      Shared design tokens (dark theme colors, fonts, radii, tabular digits) for both pages.
docs/fonts/         Self-hosted Inter and Manrope (Latin subsets, SIL Open Font License).
docs/app/signals.js Today's signals and the scoring formula (one comment block).
                    Shared by the live score and the history.
docs/app/history.js Daily Burst Index history since 2026-10-23, the main chart
                    (hover crosshair), and the card sparklines.
docs/app/congress.js          "Capitol Hill AI trades" panel: buys/sells chart from the
                              daily summary, and live member search (Bargo, from the browser).
docs/app/congress-common.js   AI universe (27 tickers), checkTicker, and party matching, shared by the panel, watchlist, and script.
docs/app/watchlist.js         The #watchlist view: pick stocks from the AI universe, per-ticker trades, "Who traded it?".
docs/app/config.js            KILL SWITCHES: `COMMUNITY.enabled` and `EXPLAIN.enabled` (AI brief) + public Supabase URL and key.
docs/app/community.js         Community UI: crowd vote (gauge card) and watch counts (watchlist); reads aggregates, writes via the Edge Function.
supabase/migrations/          Community database: tables (RLS on, no anon policies), read/write functions, cleanup job.
supabase/functions/community/ Edge Function: the only write path (validation, dedupe, rate limits, 429).
docs/app/explain.js           AI brief UI ("Why is it [score]?" under the score): sends numbers only, shows the brief as text, hides on any error.
supabase/functions/explain/   Edge Function for the AI brief: validation, daily cache, rate limits (429), OpenRouter call, output check.
                              prompt.js holds the prompt, validation, facts, and output check (shared with the eval).
scripts/check-universe.mjs    Fails if the Edge Function's ticker list differs from the app's AI universe.
scripts/test-rate-limit.sh    Shows the 429 limits (per visitor, per IP, AI brief per IP) for Build 5 evidence.
scripts/check-explain.mjs     Fails if prompt.js's signals, bounds, or bands differ from docs/app/signals.js.
scripts/eval-brief.mjs        AI brief eval: 10 cases, 4 rules, against the live function → docs/build5/brief-eval-<version>.md.
.github/workflows/community-keepalive.yml  Weekly read of a public aggregate so the free project doesn't pause.
docs/data/congress-ai-summary.json   Daily AGGREGATES (no raw trade records).
docs/data/party-lookup.json   Seat/name → party, from congress-legislators (CC0).
docs/data/members.json        Current members' public names, for search spelling help (CC0).
scripts/update-congress-summary.mjs  Builds both data files (no dependencies).
.github/workflows/congress-trades.yml Runs the script daily and commits data changes to main.
docs/index.html     Public Product Page and living PRD (GitHub Pages, from main → /docs).
docs/*.png          Screenshots shown on the Product Page.
README.md           Course instructions and quick run steps.
AGENTS.md           This file.
tests/README.md     Verification guidance (Build 4).
```
- **Signals:** Polymarket Gamma API (`gamma-api.polymarket.com/markets?slug=…`), Polymarket price history (`clob.polymarket.com/prices-history`), and OpenRouter (`openrouter.ai/api/v1/models`), all public with no keys. The manual signal is `MANUAL_SIGNAL` at the top of `docs/app/signals.js`; add each new quarter's figure at the top of its `values` list. OpenRouter skips `:batch` variants (discounted copies of listed models) and compares models released in the last 180 days with the 365 days before that (`OPENROUTER_WINDOW` in `signals.js`). The tech valuation signal is `VALUATION_SIGNAL` in `signals.js` (see **Weekly valuation update** under Commands); it counts from `added` (Dec 1, 2026) via the `since` field in `SIGNALS`, and the history chart marks that date (`MARKERS` in `main.js`). A signal with a `since` date is only required for like-for-like on days from that date. Don't use free financial-data APIs (FMP, Finnhub, Twelve Data) for public display: their terms don't allow it. Each signal's card-face explanation is its `measures` line in `SIGNALS`; each band's headline sentence is its `meaning` in `BANDS`.
- **Congress trades (Bargo):** **never commit raw trade records.** Bargo's terms forbid republishing them (files, feeds, or serving them from our site); only aggregates that can't be used to reconstruct records are allowed, plus live results fetched by the visitor's browser. Bargo attribution must stay visible without scrolling (top bar) and next to the panel. The optional key is the GitHub secret `BARGO_API_KEY` (locally: `.env`); never put it in the page. Without a key, Bargo allows 30 requests and 100 rows per IP per day, and returns an *empty* list (not an error) when the row quota runs out. Member search asks for 10 rows per search (about 10 searches a day per network address, shared on the same Wi-Fi). The summary counts every record Bargo returns (no extra de-duplication: identical-looking records are usually separate trades, e.g. self vs. spouse accounts). **Bargo's `page` parameter starts at 0** (`page=1` is the second page), which its docs don't say. Don't show Bargo's `perf_pct`/`outcome` fields (estimates; see PRD non-goal #4). The trade-size filter (`AMOUNT_FILTERS` in `congress-common.js`: low end of the disclosed range ≥ $15,001 / $50,001 / $250,001) uses `amount_filters` in the summary, which holds **buy/sell counts by chamber and party only**: no tickers or amounts, because large trades are rare and small groups could otherwise be traced to one record. **AI universe:** `AI_UNIVERSE` in `congress-common.js` (27 US-listed tickers in 3 groups; `CORE_TICKERS` = the original 9). The summary's top level is the Core 9 (default view) and `universe` holds the same aggregates for all 27; `by_ticker` covers all 27. Never publish ticker × party breakdowns (small cells could identify a trade). One run uses ~27 requests and ~80 rows of the key's 100/1,000. To add a ticker: add a row to `AI_UNIVERSE`, then run the workflow and check "rows left" in its log. **Every ticker input goes through `checkTicker`** (only universe tickers are accepted: picker, `?watch=` links, stored lists). **Watchlist:** the `#watchlist` view (`watchlist.js`), saved in `localStorage` under `burst-or-not:watchlist` (ticker symbols only); "Who traded it?" uses `bargoLookup` in `congress.js`, so it shares the 10-lookups-per-session cap with member search, and shows counts only, never performance. The panel is not part of the Burst Index.
- **Design:** both pages load `docs/theme.css`; use its variables (`--bg`, `--card`, `--text`, `--accent`, `--up`/`--down`, ...) rather than new hex colors. Green/red (`--up`/`--down`) mean only up/down and purchase/sale. Keep body text at `--text-2` or brighter (no faint grey body text); `--muted` is for small labels. Fonts are self-hosted, so the CSP needs no font hosts.
- **History:** each past day is recalculated with today's formula. A past day only counts if it has the same signals as today, so a failed source never creates a fake jump.
- **Security:** both pages have a Content-Security-Policy `<meta>` tag. **No inline scripts or `onclick` handlers** (the policy blocks them): put JavaScript in `.js` files and custom click events on `data-ph-event="name"`. A new API host must be added to the app's `connect-src`, or the browser blocks it. Escape every third-party string with `escapeHtml` before using `innerHTML` (or use `textContent`). Member search input is checked by `checkQuery` in `congress.js`; a query matching no current member (`members.json`) gets "Did you mean…?" suggestions before any Bargo call. Workflow actions are pinned to commit SHAs with the version in a comment.
- **Analytics:** PostHog (US Cloud) is on both pages via the shared `docs/posthog.js` (snippet, input masking in replays, and a `before_send` hook that strips `?member=` from event and replay URLs). Custom events: `signals_refreshed` (with `froth_score`, `signals_loaded`), `signal_card_opened` (with `signal`), `chart_range_changed` (with `range`), `congress_search` (counts only, never the query; `suggestions_shown` when "Did you mean" appeared), `congress_amount_filter` (with `min_amount`, `label`), `refresh_cooldown_hit` (with `seconds_left`), `search_limit_hit` (with `cap`), `congress_scope_changed` (with `scope`: core or universe), `watchlist_opened` (with `count`), `watchlist_changed` (with `count`, `tickers`, `reason`), `watchlist_lookup` (with `ticker`), and, when community features are on, `community_watch_viewed` (with `tickers_shown`, `top_shown`), `crowd_vote_cast` (with `choice`), `crowd_results_viewed` (with `votes_bucket`, `voted`), and `rate_limit_hit` (with `endpoint`: watch, vote, or explain), and, when the AI brief is on, `ai_brief_viewed` (with `cached`, `band`). Refresh has a 30 s cooldown and member search is debounced, cached for the visit, and capped at 10 live searches per session (client-side courtesy throttles; see SECURITY.md). The `phc_` project token is a public client-side key that PostHog designs to live in browser code, so it is the one exception to rule 5 below. Never commit a `phx_` personal API key.
- **Data & sign-in:** no sign-in. Scores are computed in the visitor's browser, the Congress summary is a static JSON file, and member searches go straight from the browser to Bargo. The only stored data is the **community backend** (Supabase): anonymous watchlists and daily crowd votes, keyed by a random visitor ID, plus the AI brief's daily cache (numbers and the brief text only; see SECURITY.md).
- **Community backend (Supabase), rules:**
  - Row Level Security is on for **every** table with **no** policies for anon/authenticated; never add one. The browser reads only through the aggregate functions `watch_counts()`, `most_watched_week()`, `crowd_today()`, which withhold small numbers (fewer than 3 watchers, fewer than 5 votes).
  - The browser **never writes to tables**. Every write goes through the `community` Edge Function (`POST /community/watch`, `POST /community/vote`), which validates tickers against the AI universe, dedupes (database keys), and rate-limits with HTTP 429 + `Retry-After`: per visitor 20 watch syncs/hour and 3 vote attempts/day; per IP 600 requests/hour and 300 votes/day (raised because a class shares one campus IP).
  - Keys: the Project URL and anon/publishable key are public and live in `docs/app/config.js`. The service role / secret key is injected by Supabase into the function and must never be copied anywhere. `IP_HASH_SALT` is a Supabase function secret. No GitHub secrets are used.
  - The UI fails closed (hidden if Supabase can't be reached) and a browser counts as "watching" only after its visitor has changed their watchlist (the Core 9 default isn't counted). Test UI changes with writes intercepted, so test data never reaches the real database.
  - If you change `AI_UNIVERSE`, run `node scripts/check-universe.mjs`, update `supabase/functions/community/universe.js`, and redeploy the function.
- **AI brief ("Why is it [score]?"), rules:**
  - The `explain` Edge Function is the only place an AI model is called. The browser sends **numbers only** (sub-scores, raw figures, index, 30-day change, method-change flag, driver id); never add a free-text field (names, queries, market titles) to its input.
  - Prompt, validation, facts text, and the output check live in `supabase/functions/explain/prompt.js`. **Any change to the prompt or facts wording: bump `PROMPT_VERSION`, redeploy, and re-run the eval** (`node scripts/eval-brief.mjs`); keep the scorecard in `docs/build5/`. If `SIGNALS`, `BOUNDS`, or `BANDS` in `signals.js` change, run `node scripts/check-explain.mjs` and update prompt.js.
  - The output check (grounded numbers, names the driver, ≤ 3 sentences and ≤ 420 characters, no advice or prediction words) runs before a brief is shown or cached; never bypass it. The page shows the brief with `textContent` and the label "AI-written summary · not investment advice".
  - `OPENROUTER_API_KEY` is a Supabase function secret only ($5 credit limit, expires early Jan 2027). Never put it in the page, the repo, `.env.example`, GitHub, logs, or chat.
  - Limits (429 + `Retry-After`): 120 requests/hour per IP; new briefs 20/day per IP and 60/day site-wide. One brief per day per input set (cache table `ai_briefs`, RLS on, no policies).

## 3. Commands
- **Setup / install dependencies:** None. You need Python 3 (preinstalled on macOS), a browser, and an internet connection.
- **Run locally:** from the repo root, run `python3 -m http.server 8000 --directory docs`, then open http://localhost:8000/app/ (app) or http://localhost:8000/ (Product Page). Serving `docs` keeps local paths the same as the live site. Stop the server with Ctrl+C. Serve over localhost rather than opening the file directly: the app uses JavaScript modules, which browsers block on `file://`, and PostHog needs a real origin.
- **Community backend setup (once):** Supabase account (free, no card) → new project `burst-or-not` (East US) → Authentication: turn off "Allow new users to sign up" → copy the Project URL and anon/publishable key into `docs/app/config.js` (public). Then from the repo:
  1. `npx supabase login` and `npx supabase link --project-ref <ref>` (the ref is the part before `.supabase.co`; the CLI token stays on your laptop).
  2. `npx supabase secrets set IP_HASH_SALT=$(openssl rand -hex 32)` (never paste or print it).
  3. `npx supabase db push` (tables, RLS, functions, cleanup job) and `npx supabase functions deploy community`.
  4. Check: Supabase → Advisors → Security Advisor shows no "RLS disabled" warnings; `bash scripts/test-rate-limit.sh visitor` ends with `RESULT: PASS`.
- **Deploy backend changes:** `npx supabase db push` for new migrations (add a new file; never edit an applied one), `npx supabase functions deploy community` for function changes.
- **Rollback (kill switch, target under 2 minutes):** open a PR that sets `enabled: false` in `docs/app/config.js`, merge it, and wait for "pages build and deployment" (about a minute). Hard-refresh the live app: no community UI, **no requests to `supabase.co`** in DevTools → Network, and the index, cards, chart, Capitol Hill panel, and watchlist all work with no console errors. To turn it back on, reverse the PR. Emergency extra: pausing the project in the Supabase dashboard also hides the features (the UI fails closed).
- **Rate-limit evidence:** `bash scripts/test-rate-limit.sh visitor` (expects 200 × 20 then 429 × 5) and `bash scripts/test-rate-limit.sh ip` (expects a 429 by request 601). Requests are empty watchlist syncs, so no data is written. Run the `ip` test **off campus**: it uses up the network's hourly allowance.
- **AI brief setup and deploy:**
  1. Set the secret in a plain Terminal from the repo (the owner does this; never paste the key into chat or a file): `read -s KEY && npx supabase secrets set OPENROUTER_API_KEY="$KEY" && unset KEY`. Check with `npx supabase secrets list` (names and fingerprints only).
  2. `npx supabase db push` (the `ai_briefs` table) and `npx supabase functions deploy explain`. Redeploy after any change in `supabase/functions/explain/`.
  3. Check: `node scripts/eval-brief.mjs` (it calls the live function and uses about 9 of the 60 new briefs a day; a 429 stops it) and `bash scripts/test-rate-limit.sh explain` (a 429 by request 121; invalid requests only, no AI calls, but it blocks the brief on that network for up to an hour).
- **AI brief kill switch:** open a PR setting `enabled: false` in `EXPLAIN` (`docs/app/config.js`), merge, and wait for the Pages deploy. Check the live app: no "Why is it…?" box and no requests to `functions/v1/explain` in DevTools → Network; everything else works. Reverse the PR to turn it back on.
- **Rotate the OpenRouter key** (before it expires in early January 2027, or if it may have leaked): on OpenRouter create a new key with a credit limit (e.g. $5), set it with step 1 above (no redeploy needed), then delete the old key on OpenRouter.
- **Keep-alive:** `.github/workflows/community-keepalive.yml` runs Mondays at 14:23 UTC (and on Actions → "Community keep-alive" → Run workflow). It reads `crowd_today()` with the public key from `docs/app/config.js`, read-only permissions, no secrets, so the free project doesn't pause after 7 idle days. If it fails, check the project isn't paused (Supabase dashboard → Restore).
- **Weekly valuation update (every Friday or Monday):**
  1. Open FactSet Earnings Insight: https://www.factset.com/earningsinsight (free PDF, published Fridays) or the latest post at https://insight.factset.com/topic/earnings .
  2. Find the S&P 500's **forward 12-month P/E** and the **Information Technology** sector's forward 12-month P/E (chart "S&P 500 Sector-Level Forward 12M P/E Ratios", or the text), and the date of that data.
  3. In `docs/app/signals.js`, add a new entry at the **top** of `VALUATION_SIGNAL.values`: `{ asOf: "YYYY-MM-DD", techPE: 00.0, marketPE: 00.0, effective: "<today>", report: "<report date, e.g. Nov 20, 2026>", url: "<report link>" }`. `asOf` is the data date; `effective` is the day you add it.
  4. Open a PR; after merge the card shows the new figure and the "may be out of date" note (shown after 14 days) disappears.
- **Refresh Congress data locally:** `node --env-file=.env scripts/update-congress-summary.mjs` (key optional), or on GitHub: Actions → "Update Congress AI trades summary" → Run workflow.
- **Check for secrets:** `bash scripts/check-secrets.sh` (current files + full git history; uses gitleaks if installed). Run before every PR; it must end with "RESULT: No secrets found". Security overview: `SECURITY.md`.
- **Run deterministic tests:** None yet.
- **Run model evals:** None yet (Build 4).
- **Manual check:** the page loads the Burst Index, the history chart, and three cards; hovering the chart shows each day's index and sub-scores; the 1W / 1M / 3M / All tabs update the change, chart, driver line, sparklines, and data table; the chart's last point matches the headline number; "Refresh signals" shows "Refreshing…" and then a new "Updated" time; opening a card shows its drivers; PostHog → Activity shows `$pageview`, `signals_refreshed`, `signal_card_opened`, and `chart_range_changed`.
- **Deploy (GitHub Pages):** there is no build step. Pages publishes the `/docs` folder of `main` (Settings → Pages → Source: "Deploy from a branch", `main`, `/docs`), so **merging a PR to `main` is the deploy**. Every push to `main` starts the "pages build and deployment" workflow, which takes about a minute. Never push straight to `main` yourself; open a PR (the daily data bot below is the one exception).
- **Verify a deploy:**
  1. `gh run list --workflow pages-build-deployment --limit 1` shows `completed success` for the merge commit (or Actions tab → "pages build and deployment").
  2. `curl -sI https://building-with-ai-f26.github.io/at3686-build1/app/` returns `200`, and `curl -s` of a changed file shows the new content (Pages caches for up to 10 minutes; add `?v=1` to skip the cache).
  3. Open the live app in a browser (hard refresh: Cmd+Shift+R) and run the manual check above, including the Console showing no errors or Content-Security-Policy violations, and the Capitol Hill panel showing today's summary.
  4. Check at phone width (390 px) that the page doesn't scroll sideways.
- **Daily Congress data:** `.github/workflows/congress-trades.yml` runs every day at 13:17 UTC (and on Actions → "Update Congress AI trades summary" → Run workflow). It runs `scripts/update-congress-summary.mjs`, and if `docs/data/*.json` changed it commits to `main` as `github-actions[bot]`, which triggers a normal Pages deploy. If Bargo fails or the quota is used up, the job fails and the last good summary stays live. Check runs with `gh run list --workflow congress-trades.yml`.
- **Where the Bargo key lives:** repo Settings → Secrets and variables → Actions → Repository secrets → `BARGO_API_KEY`. Only the workflow reads it (as an environment variable); it is never in the repo, the logs, or the page. Locally it goes in `.env` (ignored by Git). To rotate it: get a new key from https://www.bargo.ai/free-apis/dash and update the secret.

## 4. Non-Negotiable Engineering Rules
1. **Plan before coding:** Before touching multiple files, propose a brief plan and wait for approval.
2. **Small batches:** Make small, focused changes that can be reviewed and explained by a human in a single Pull Request.
3. **Explainability:** Avoid unnecessary abstractions or dependencies. Help the human builder understand the main components, what changed, why it matters, what could break, and how it was checked.
4. **Verify changes:** Run relevant checks. For a reproducible logic bug, use a failing test to demonstrate the fix when practical. Record manual checks and known limitations; follow the selected Build 4 evaluation track.
5. **Zero secrets in code:** Never hardcode API keys, tokens, or credentials. Always read from environment variables (`.env`) and update `.env.example` when new variables are needed.
6. **Stop when looping:** If a fix fails twice in a row, stop, summarize what failed, and ask the human before trying a third approach.

## 5. Ask Me First
Get the human builder's explicit approval, in this conversation, before any of these. Approval for one action doesn't carry over to the next.
- **Merging to `main`:** open a PR and let the human merge it (the daily data bot is the only automatic exception).
- **Anything involving secrets:** adding, rotating, printing, or moving API keys or tokens (including `BARGO_API_KEY` and the contents of `.env`).
- **Changing GitHub Actions workflow permissions:** any edit to a `permissions:` block, or a new workflow that needs write access.
- **Deleting anything:** data, files, branches, or PostHog recordings.
