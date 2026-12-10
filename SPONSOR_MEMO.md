# Sponsor Memo: Burst or Not

**Ariel Tu · Software Engineering with AI · Fall 2026**
Live app: https://building-with-ai-f26.github.io/at3686-build1/app/

## Decision: Continue, at a small scope

Burst or Not is live, costs almost nothing to run, and real visitors use it: 74 visitors, 111 sessions, and 38% of app sessions went on to explore what drives the score (PostHog, Nov 17 – Dec 9). The AI brief passes my eval 10/10. I want to keep it running and improve the inputs, not add features. The crowd vote got one vote, so I would not build more community features yet.

## What I realistically need

"More AI" is not the bottleneck. Broken down:

1. **Better data, not better models.** Two of four signals (AI's share of VC, tech valuation) are typed in by hand each week, because free APIs don't allow public display. I need licensed or automated sources: earnings from SEC EDGAR (free) and a funding dataset I am allowed to show.
2. **Judgment on the scoring.** The weights and the Fearful-to-Frothy cutoffs are my calls. Someone who prices markets for a living should pressure-test them.
3. **Users beyond class.** The natural first audience is MBA and VC-curious students, starting with Stern Tech Stack.
4. **AI only where it helps.** The model's one job is explaining each day's score in plain English. Claude Haiku does that well enough; I don't need a bigger model.

## Fixed costs (next 3 months)

| Item | Cost |
|---|---|
| Claude Pro subscription (building with Claude Code) | $20/month → **$60** |
| Hosting: GitHub Pages, Supabase Free, PostHog free tier | **$0** |
| OpenRouter prepaid AI credit (hard cap) | **$5**, already paid |
| Custom domain | Optional; skipping for now |
| **Total** | **≈ $65** |

## Variable costs

- **AI brief:** $0.00013 per brief with Claude Haiku, the model my eval approved (1 → 7 → 10 of 10 after two prompt fixes).
- **Per user:** about $0. Briefs are cached once per day and shared by every visitor, so AI cost does not grow with traffic. The hard ceiling is 60 new briefs a day, under $0.25 a month.
- **Data:** $0 today (public APIs and hand entry). Licensed funding data would become the main variable cost.
- **Per completed task:** under $0.001.

## Domain expertise I need

- **A markets or valuation practitioner** (public-equities analyst or VC) to review which signals belong in the index, how they are weighted, and where "Frothy" should start.
- **Someone who knows financial-data licensing,** to tell me what I can legally display and what a student or startup license costs.
- **An AI professor** to review how I test the AI brief: whether 10 test cases are enough, and how to catch subtle misreadings of the numbers that my automated rules miss.

## Stakeholder meetings that would help

- **Crunchbase or PitchBook:** an academic or startup data license for AI funding figures, replacing my hand-entered VC signal.
- **A Stern finance faculty member** to sanity-check the scoring before I share it more widely.

## Risks I'm managing

- **Operational:** weekly hand entry; the OpenRouter key expires Jan 5 (I'll rotate it); free Supabase pauses without traffic (a weekly keep-alive runs).
- **Security:** keys stay server-side, with row-level security, rate limits and a $5 cap. Anonymous votes can be repeated by clearing browser storage, which is acceptable for a non-binding poll.
- **What broke and how I recovered:** a fake 29-point drop (chart compared mismatched days), a noisy price signal (duplicate model listings), Congress data blocked on campus Wi-Fi (fell back to a daily snapshot), and empty AI briefs (found in Supabase logs; turned off hidden reasoning). Any release rolls back in under a minute.

*Not investment advice.*
