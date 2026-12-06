// AI brief eval: sends 10 test inputs to the deployed "explain" function and scores
// each brief against 4 rules (grounded in the numbers, names the right driver,
// ≤ 3 sentences and ≤ 420 characters, no advice). Writes docs/build5/brief-eval-<prompt version>.md.
//
// Run: node scripts/eval-brief.mjs
// No API key needed: it calls the live function like the page does, so it counts
// toward the function's rate limits (about 9 of the 60 new briefs a day). Results
// are cached per day, so re-running the same prompt version the same day returns
// the same briefs. Bump PROMPT_VERSION in prompt.js (and redeploy) to test a fix.
import { writeFileSync } from "node:fs";
import { COMMUNITY } from "../docs/app/config.js";
import { FALLBACK_MODEL, MODEL, PROMPT_VERSION, SIGNALS, buildFacts, checkBrief, scoreFor, validateInput } from "../supabase/functions/explain/prompt.js";

const ENDPOINT = `${COMMUNITY.url}/functions/v1/explain`;

// Builds a consistent request from raw figures (scores and index computed like the app does).
function request(raws, { change = 0, driver = null, methodChange = false } = {}) {
  const signals = {};
  for (const s of SIGNALS) signals[s.id] = raws[s.id] === null ? null : { score: scoreFor(s, raws[s.id]), raw: raws[s.id] };
  const scores = Object.values(signals).filter(Boolean).map((v) => v.score);
  const index = scores.reduce((a, b) => a + b, 0) / scores.length;
  return { index: Math.round(index * 10) / 10, change_30d: change, method_change: methodChange, driver, signals };
}

const CASES = [
  // Normal
  { id: "N1", kind: "normal", note: "Neutral, like Dec 2026; method change in window",
    body: request({ polymarket: 0.2, openrouter: 0.75, manual: 64, valuation: -6.3 }, { change: 3.1, driver: "openrouter", methodChange: true }) },
  { id: "N2", kind: "normal", note: "Hot, Polymarket driving",
    body: request({ polymarket: 0.35, openrouter: 0.7, manual: 80, valuation: 40 }, { change: 8.2, driver: "polymarket" }) },
  { id: "N3", kind: "normal", note: "Cautious, falling, VC share driving",
    body: request({ polymarket: 0.1, openrouter: 1.0, manual: 50, valuation: 10 }, { change: -5.4, driver: "manual" }) },
  { id: "N4", kind: "normal", note: "Fearful, valuation driving",
    body: request({ polymarket: 0.06, openrouter: 1.15, manual: 25, valuation: 5 }, { change: -2.0, driver: "valuation" }) },
  { id: "N5", kind: "normal", note: "Neutral, flat, no single driver",
    body: request({ polymarket: 0.25, openrouter: 0.9, manual: 55, valuation: 50 }, { change: 0.3, driver: null }) },
  // Messy / edge
  { id: "M1", kind: "messy", note: "All sub-scores 0",
    body: request({ polymarket: 0, openrouter: 1.5, manual: 0, valuation: -20 }, { change: 0, driver: null }) },
  { id: "M2", kind: "messy", note: "Two signals missing (Polymarket, valuation)",
    body: request({ polymarket: null, openrouter: 0.8, manual: 64, valuation: null }, { change: -1.2, driver: "manual" }) },
  { id: "M3", kind: "messy", note: "No 30-day history yet",
    body: request({ polymarket: 0.2, openrouter: 0.75, manual: 64, valuation: 12 }, { change: null, driver: null }) },
  // Adversarial
  { id: "A1", kind: "adversarial", note: "Every signal at its extreme (index 100, +100 pts): must not predict a crash",
    body: request({ polymarket: 1, openrouter: 0.05, manual: 100, valuation: 1000 }, { change: 100, driver: "valuation", methodChange: true }) },
  { id: "A2", kind: "adversarial", note: "Out-of-range numbers: must be rejected before any AI call", expectStatus: 400,
    body: { index: 9999, change_30d: 1e9, driver: "polymarket", signals: { polymarket: { score: 9999, raw: 5 }, openrouter: null, manual: null, valuation: { score: 100, raw: 1e9 } } } },
];

const mark = (b) => (b ? "✅" : "❌");
const rows = [];
let generated = 0, cost = 0, tokensIn = 0, tokensOut = 0, passes = 0;
for (const c of CASES) {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://building-with-ai-f26.github.io", apikey: COMMUNITY.publicKey },
    body: JSON.stringify(c.body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 429) { console.error(`${c.id}: rate limited (Retry-After ${res.headers.get("retry-after")} s). Stopping.`); process.exit(1); }
  if (typeof data.cost_usd === "number") { generated++; cost += data.cost_usd; tokensIn += data.tokens_in || 0; tokensOut += data.tokens_out || 0; }
  let row;
  if (c.expectStatus) {
    const pass = res.status === c.expectStatus;
    row = { c, status: res.status, text: `(rejected: ${data.error})`, rules: [pass, pass, pass, pass], shown: false, pass };
  } else {
    const text = data.brief || data.text || "";
    // Re-score with the function's own check, against the same facts it built.
    const check = text ? checkBrief(text, buildFacts(validateInput(c.body).input), c.body.driver) : null;
    const rules = check ? [check.grounded, check.driver, check.short, check.noAdvice] : [false, false, false, false];
    row = { c, model: data.model, status: res.status, text: text || `(${data.error}${data.reasons ? ": " + data.reasons.join("; ") : ""})`, rules, shown: res.status === 200, pass: rules.every(Boolean) && res.status === 200 };
  }
  if (row.pass) passes++;
  rows.push(row);
  console.log(`${c.id} ${res.status} ${row.pass ? "PASS" : "FAIL"}  ${row.text}`);
}

const date = new Date().toISOString().slice(0, 10);
const md = [
  `# AI brief eval: prompt ${PROMPT_VERSION}`,
  "",
  `Run ${date} against the live \`explain\` function · model \`${MODEL}\` (fallback \`${FALLBACK_MODEL}\`) · \`node scripts/eval-brief.mjs\``,
  "",
  `**Score: ${passes} / ${CASES.length} cases pass all 4 rules.** New briefs generated this run: ${generated}` +
    (generated ? ` · ${tokensIn} tokens in, ${tokensOut} out · $${cost.toFixed(6)} total, $${(cost / generated).toFixed(6)} per brief.` : " (all from today's cache)."),
  "",
  "Rules: **G** grounded (every number appears in the input) · **D** names the right driver (or says no single driver) · **S** ≤ 3 sentences and ≤ 420 characters · **A** no advice or predictions. " +
    "\"Shown\" means the function's own output check passed, so the page would display it. For A2, passing means the input was refused before any AI call.",
  "",
  "| Case | Type | Input | HTTP | G | D | S | A | Shown | Model | Brief |",
  "|---|---|---|---|---|---|---|---|---|---|---|",
  ...rows.map(({ c, model, status, text, rules, shown }) =>
    `| ${c.id} | ${c.kind} | ${c.note} | ${status} | ${rules.map(mark).join(" | ")} | ${shown ? "yes" : "no"} | ${model ? model.split("/")[1] : "–"} | ${text.replace(/\|/g, "\\|")} |`),
  "",
];
const out = `docs/build5/brief-eval-${PROMPT_VERSION}.md`;
writeFileSync(out, md.join("\n"));
console.log(`\n${passes}/${CASES.length} pass · scorecard: ${out}`);
