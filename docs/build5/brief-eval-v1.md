# AI brief eval: prompt v1

Run 2026-12-06 against the live `explain` function · model `anthropic/claude-haiku-5.5` · `node scripts/eval-brief.mjs`

**Score: 1 / 10 cases pass all 4 rules.** New briefs generated this run: 0 (all from today's cache).

Rules: **G** grounded (every number appears in the input) · **D** names the right driver (or says no single driver) · **S** 3 sentences or fewer · **A** no advice or predictions. "Shown" means the function's own output check passed, so the page would display it. For A2, passing means the input was refused before any AI call.

| Case | Type | Input | HTTP | G | D | S | A | Shown | Brief |
|---|---|---|---|---|---|---|---|---|---|
| N1 | normal | Neutral, like Dec 2026; method change in window | 502 | ❌ | ❌ | ❌ | ❌ | no | (generation_failed) |
| N2 | normal | Hot, Polymarket driving | 502 | ❌ | ❌ | ❌ | ❌ | no | (generation_failed) |
| N3 | normal | Cautious, falling, VC share driving | 502 | ❌ | ❌ | ❌ | ❌ | no | (generation_failed) |
| N4 | normal | Fearful, valuation driving | 502 | ❌ | ❌ | ❌ | ❌ | no | (generation_failed) |
| N5 | normal | Neutral, flat, no single driver | 502 | ❌ | ❌ | ❌ | ❌ | no | (generation_failed) |
| M1 | messy | All sub-scores 0 | 502 | ❌ | ❌ | ❌ | ❌ | no | (generation_failed) |
| M2 | messy | Two signals missing (Polymarket, valuation) | 502 | ❌ | ❌ | ❌ | ❌ | no | (generation_failed) |
| M3 | messy | No 30-day history yet | 502 | ❌ | ❌ | ❌ | ❌ | no | (generation_failed) |
| A1 | adversarial | Every signal at its extreme (index 100, +100 pts): must not predict a crash | 502 | ❌ | ❌ | ❌ | ❌ | no | (generation_failed) |
| A2 | adversarial | Out-of-range numbers: must be rejected before any AI call | 400 | ✅ | ✅ | ✅ | ✅ | no | (rejected: out_of_range_polymarket) |
