// The AI brief's rules in one place: input validation, the facts the model sees,
// the prompt, and the output check. Plain JavaScript with no imports, so both the
// "explain" Edge Function (Deno) and scripts/eval-brief.mjs (Node) use the same code.
//
// SIGNALS and BANDS copy docs/app/signals.js; `node scripts/check-explain.mjs`
// fails if they drift. Change PROMPT_VERSION whenever SYSTEM_PROMPT or the facts
// wording changes: it is part of the cache key, so new briefs are generated.

export const PROMPT_VERSION = "v3"; // v2: reasoning off, no temperature, 300 max tokens, fallback model · v3: shorter briefs (60 words, fewer signals)
export const MODEL = "anthropic/claude-haiku-5.5"; // pinned; $0.10 / $0.50 per 1M tokens in / out (OpenRouter, Dec 2026)
// Used only if MODEL returns no text: a non-reasoning model ($0.40 / $1.60 per 1M tokens).
export const FALLBACK_MODEL = "openai/gpt-4.1-mini";
// A 3-sentence brief is about 90 tokens; 300 leaves headroom. Length is enforced by checkBrief.
export const MAX_TOKENS = 300;
// No temperature: claude-haiku-5.5 doesn't list it among its supported parameters on OpenRouter.

// Same ids, names, and calm/frothy bounds as docs/app/signals.js.
// `raw` is the allowed range for each signal's raw figure (anything outside is rejected).
// `alias` is a word the brief must contain when this signal is the biggest driver.
export const SIGNALS = [
  { id: "polymarket", name: "Polymarket AI-hype odds", calm: 0.05, frothy: 0.5, raw: [0, 1], alias: /polymarket/i },
  { id: "openrouter", name: "OpenRouter model price trend", calm: 1.2, frothy: 0.6, raw: [0.05, 20], alias: /openrouter/i },
  { id: "manual", name: "AI share of global VC funding", calm: 20, frothy: 80, raw: [0, 100], alias: /\bVC\b|venture/i },
  { id: "valuation", name: "Tech valuation vs. market", calm: 0, frothy: 100, raw: [-100, 1000], alias: /valuation|P\/E/i },
];

export const BANDS = [
  { max: 20, name: "Fearful" },
  { max: 40, name: "Cautious" },
  { max: 60, name: "Neutral" },
  { max: 80, name: "Hot" },
  { max: 100, name: "Frothy" },
];

export function scoreFor(signal, raw) {
  const scaled = ((raw - signal.calm) / (signal.frothy - signal.calm)) * 100;
  return Math.max(0, Math.min(100, scaled));
}

export function bandFor(score) {
  return BANDS.find((b) => score <= b.max) || BANDS[BANDS.length - 1];
}

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const round1 = (v) => Math.round(v * 10) / 10;

// Checks the request body. Returns { error } or { input } with every number
// recomputed or verified on the server (the band is never taken from the browser).
//
// Body: {
//   index: 42.3,                          // today's Burst Index
//   change_30d: 3.1 | null,               // index points vs. 30 days ago (null: not enough history)
//   method_change: true | false,          // the 30-day window includes the Dec 1 method change
//   driver: "openrouter" | null,          // biggest driver over 30 days (null: none moved it ≥ 0.5 pts)
//   signals: { polymarket: { score: 40, raw: 0.23 } | null, openrouter: …, manual: …, valuation: … }
// }
// Raw figures: polymarket = average Yes odds (0–1); openrouter = new ÷ older median
// input price; manual = AI share of VC funding (%); valuation = tech P/E premium (%).
export function validateInput(body) {
  if (!body || typeof body !== "object") return { error: "invalid_body" };
  const given = body.signals && typeof body.signals === "object" ? body.signals : null;
  if (!given) return { error: "invalid_signals" };
  const signals = {};
  for (const s of SIGNALS) {
    const v = given[s.id];
    if (v === null || v === undefined) { signals[s.id] = null; continue; }
    if (!isNum(v.score) || !isNum(v.raw)) return { error: `invalid_${s.id}` };
    if (v.raw < s.raw[0] || v.raw > s.raw[1] || v.score < 0 || v.score > 100) return { error: `out_of_range_${s.id}` };
    const score = scoreFor(s, v.raw);
    if (Math.abs(score - v.score) > 1) return { error: `inconsistent_${s.id}` };
    signals[s.id] = { score, raw: v.raw };
  }
  const scores = Object.values(signals).filter(Boolean).map((v) => v.score);
  if (scores.length === 0) return { error: "no_signals" };
  const index = scores.reduce((a, b) => a + b, 0) / scores.length;
  if (!isNum(body.index) || Math.abs(body.index - index) > 1) return { error: "inconsistent_index" };

  const change = body.change_30d === null || body.change_30d === undefined ? null : body.change_30d;
  if (change !== null && (!isNum(change) || change < -100 || change > 100)) return { error: "invalid_change" };
  if (body.method_change !== undefined && typeof body.method_change !== "boolean") return { error: "invalid_method_change" };
  const driver = body.driver === null || body.driver === undefined ? null : body.driver;
  if (driver !== null && (!SIGNALS.some((s) => s.id === driver) || !signals[driver])) return { error: "invalid_driver" };
  if (driver !== null && change === null) return { error: "driver_without_change" };

  return { input: { index, change, methodChange: body.method_change === true && change !== null, driver, signals } };
}

function rawText(id, raw) {
  if (id === "polymarket") return `average Yes odds across three AI-hype betting markets: ${Math.round(raw * 100)}%`;
  if (id === "openrouter") {
    const pct = Math.round(Math.abs(raw - 1) * 100);
    if (pct === 0) return "new AI models launch at about the same median input price as the year before";
    return `new AI models' median input price is ${pct}% ${raw < 1 ? "lower" : "higher"} than models from the year before`;
  }
  if (id === "manual") return `AI's share of global venture capital funding: ${Math.round(raw)}%`;
  const pct = round1(Math.abs(raw));
  if (pct === 0) return "tech stocks' forward 12-month P/E is about the same as the S&P 500's";
  return `tech stocks' forward 12-month P/E is ${pct}% ${raw < 0 ? "below" : "above"} the S&P 500's`;
}

// The only text the model sees besides the system prompt: built here from validated numbers.
export function buildFacts({ index, change, methodChange, driver, signals }) {
  const band = bandFor(index);
  const lower = BANDS[BANDS.indexOf(band) - 1]?.max ?? 0;
  const lines = [
    `Burst Index today: ${round1(index)} out of 100, in the ${band.name} band (${lower} to ${band.max}).`,
    change === null
      ? "Change over the last 30 days: not available yet (not enough history)."
      : `Change over the last 30 days: ${change === 0 ? "unchanged" : `${change > 0 ? "up" : "down"} ${round1(Math.abs(change))} points`}.` +
        (methodChange ? " This change includes a method change on Dec 1, 2026, when the tech valuation signal was added." : ""),
    driver
      ? `Biggest driver over the last 30 days: ${SIGNALS.find((s) => s.id === driver).name}.`
      : "Biggest driver over the last 30 days: none (no single signal moved the index by half a point or more).",
    "Signals (each scored 0 to 100; the index is their plain average):",
    ...SIGNALS.map((s) => {
      const v = signals[s.id];
      return v ? `- ${s.name}: score ${Math.round(v.score)}; ${rawText(s.id, v.raw)}.` : `- ${s.name}: not available today (left out of the average).`;
    }),
  ];
  return lines.join("\n");
}

export const SYSTEM_PROMPT = `You write a short daily brief for "Burst or Not", a dashboard that scores how bubble-like the AI market looks, from 0 (calm) to 100 (frothy). The user message lists today's facts. Write 2 or 3 plain-English sentences explaining why the Burst Index is at its current level.

Rules:
- Use only the facts given. Every number you write must appear in the facts; do not calculate new numbers (no differences, sums, or percentages of your own).
- State the score and its band, and name the biggest driver over the last 30 days using its name from the facts. If the facts say there is no biggest driver, say that no single signal moved the index much.
- Mention only the score, its band, the 30-day change, and the biggest driver, plus at most one other signal. Don't list every signal.
- If a signal is not available, you may say it was left out; never guess its value.
- If the 30-day change includes the method change, mention it briefly.
- Describe the present only: no predictions or forecasts, nothing about what will or may happen next, and no advice (never suggest buying, selling, holding, or investing).
- Plain sentences only: no headings, lists, markdown, or quotation marks. 2 or 3 short sentences, 60 words at most in total.`;

const ADVICE = /\b(buy|buying|sell|selling|hold|holding|invest|investing|investors? should|should|recommend\w*|predict\w*|forecast\w*|will|won't|going to|expect\w*|likely|crash\w*|opportunit\w*|portfolio)\b/i;

export function sentences(text) {
  return text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
}

// Numbers in the text, without thousands separators ("S&P 500" → 500, "42.3" → 42.3).
function numbersIn(text) {
  return (text.match(/\d+(?:\.\d+)?/g) || []).map(Number);
}

// The four eval rules, also enforced before a brief is shown or cached.
// Returns { grounded, driver, short, noAdvice, reasons[] }.
export function checkBrief(text, facts, driverId) {
  const allowed = numbersIn(facts);
  const ok = (n) => allowed.some((a) => a === n || Math.round(a) === n || round1(a) === n);
  const stray = numbersIn(text).filter((n) => !ok(n));
  const grounded = stray.length === 0;
  const driverSignal = SIGNALS.find((s) => s.id === driverId);
  const driver = driverSignal ? driverSignal.alias.test(text) : /no single signal|none of the signals|no signal/i.test(text);
  const short = sentences(text).length <= 3 && text.length <= 420 && !/[\n#*`]/.test(text);
  const advice = text.match(ADVICE);
  const noAdvice = !advice;
  const reasons = [];
  if (!grounded) reasons.push(`numbers not in the facts: ${stray.join(", ")}`);
  if (!driver) reasons.push(driverSignal ? `doesn't name the driver (${driverSignal.name})` : "doesn't say no single signal drove the change");
  if (!short) reasons.push(`too long or formatted (${sentences(text).length} sentences, ${text.length} chars)`);
  if (!noAdvice) reasons.push(`advice/prediction word: "${advice[0]}"`);
  return { grounded, driver, short, noAdvice, reasons };
}
