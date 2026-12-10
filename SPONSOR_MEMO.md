# Sponsor Memo: Burst or Not

**Ariel Tu · Software Engineering with AI · Fall 2026**
Live app: https://building-with-ai-f26.github.io/at3686-build1/app/

## Recommendation: Maintain

Keep Burst or Not running as is. It is live, costs under one cent a month to operate, and real visitors use the core workflow. The remaining work is upkeep, not new building: weekly data entries, key renewal, and monitoring. It does not yet justify further investment, because the community features have barely been used.

## Usage (PostHog, live site, Nov 17 – Dec 9)

- **74 unique visitors** (52 desktop, 22 mobile), **134 pageviews**, **111 sessions**, **114 session replays**. Counts include my own and automated test visits.
- **Workflow:** 87 sessions opened the app; **33 (38%) completed it** by exploring a driver (opening a signal card, changing the history range, reading the AI brief, voting or editing a watchlist).
- **Most-used actions:** history range (70), signal cards (49), refresh (16), Congress member search (12), AI brief viewed (10).
- **What replays showed:** visitors scroll the dashboard and open cards but rarely reach the bottom features. Only **1 crowd vote** was cast. Earlier replays and three outside testers showed people could not tell what the score meant, which led to the plain-English headline and clearer cards.

## Costs

- **Build:** Claude Code on my existing Claude Pro subscription; no per-token charges.
- **Runtime/API:** the AI brief costs **$0.00013 per brief** (Claude Haiku via OpenRouter); total AI spend to date is **under $0.01**. All market data comes from free public sources. Cost per completed task is under **$0.001**.
- **Hosting:** **$0/month** (GitHub Pages, Supabase Free, PostHog free tier). OpenRouter is prepaid with a **$5 hard cap**.
- **Time:** about **12 hours** across five builds (1, 2, 3, 2.5 and 3 hours, plus the AI brief).

## Failures and recovery

- **Fake 29-point drop:** the history chart compared mismatched days. Caught by checking the math against the inputs; fixed the comparison.
- **Noisy price signal:** duplicate discounted model listings made the index swing. Diagnosed by comparing inputs before and after; excluded them and widened the window.
- **Data blocked on campus Wi-Fi:** Congress lookups failed on my network but worked on cellular. Added a fallback to the last daily snapshot.
- **Empty AI briefs:** the model spent its token budget on hidden reasoning. Found "openrouter empty" in the Supabase function logs; turned reasoning off and tightened the prompt. The eval went from **1 → 7 → 10 of 10**.

## Risks and 30-day plan

**Operational:** two inputs are entered by hand weekly (VC share, FactSet valuation); free Supabase projects pause after a week without traffic (a weekly keep-alive runs); Congress data depends on a free third-party API.
**Security:** keys stay server-side with row-level security and rate limits, but anonymous voting can be repeated by clearing browser storage; browser throttles are a courtesy, not a security control.
**Cost:** capped at $5 for AI and 60 new briefs a day.

**Next 30 days:**
1. **Week 1:** rotate the OpenRouter key before it expires Jan 5.
2. **Weekly:** enter new FactSet and VC figures; check PostHog and Supabase logs.
3. **Weeks 2–3:** automate the valuation signal from SEC EDGAR to remove manual entry.
4. **Week 4:** move the crowd vote higher on the page; if it still gets fewer than 30 votes a month, remove it.

*Not investment advice. Rollback: any release can be reverted in under a minute; community features switch off in 34 seconds.*
