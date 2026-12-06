// "explain" Edge Function: the AI-written daily brief ("Why is it 42?").
//
//   POST /explain  { index, change_30d, method_change, driver, signals: {...} }  (numbers only; see prompt.js)
//   → 200 { ok, brief, cached, band }        a brief that passed the output check
//   → 422 { error: "brief_rejected", ... }   the model's text failed the check (not shown; cached for the day)
//   → 400 / 403 / 429 (+ Retry-After) / 502 / 500
//
// Flow: rate-limit the IP → validate the numbers → build the facts text → return
// today's cached brief for those facts if there is one → otherwise (within the
// generation limits) ask OpenRouter, check the output, cache it, return it.
//
// OPENROUTER_API_KEY is a Supabase function secret: it never reaches the browser,
// the repo, GitHub, or the logs. The key itself has a $5 credit limit on OpenRouter.
import { FALLBACK_MODEL, MODEL, MAX_TOKENS, PROMPT_VERSION, SYSTEM_PROMPT, bandFor, buildFacts, checkBrief, validateInput } from "./prompt.js";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVER_KEY = Deno.env.get("SUPABASE_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const IP_HASH_SALT = Deno.env.get("IP_HASH_SALT") ?? "";
const OPENROUTER_API_KEY = Deno.env.get("OPENROUTER_API_KEY") ?? "";

const ALLOWED_ORIGINS = new Set(["https://building-with-ai-f26.github.io", "http://localhost:8000"]);
const MAX_BODY_BYTES = 2048;
const HOUR = 3600;
const DAY = 86400;

const LIMITS = {
  ipPerHour: 120,          // all requests from one IP (each page load asks once; cache hits are cheap)
  generationsPerIpDay: 20, // new briefs (OpenRouter calls) started from one IP
  generationsPerDay: 60,   // new briefs site-wide: caps spend at about $0.01/day
};

function cors(origin: string | null): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origin && ALLOWED_ORIGINS.has(origin) ? origin : "https://building-with-ai-f26.github.io",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, apikey, authorization, x-client-info",
    "Access-Control-Expose-Headers": "Retry-After",
    "Vary": "Origin",
  };
}

function reply(origin: string | null, status: number, body: unknown, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(origin), "Content-Type": "application/json", ...extra } });
}

async function rpc(name: string, args: Record<string, unknown>) {
  const headers: Record<string, string> = { apikey: SERVER_KEY, "Content-Type": "application/json" };
  if (SERVER_KEY.startsWith("eyJ")) headers.Authorization = `Bearer ${SERVER_KEY}`;
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, { method: "POST", headers, body: JSON.stringify(args) });
  if (!response.ok) throw new Error(`rpc ${name} failed (${response.status})`);
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function ipBucket(req: Request): Promise<string> {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  return `ip:${(await sha256(`${IP_HASH_SALT}:${ip}`)).slice(0, 32)}`;
}

function secondsLeft(windowSeconds: number) {
  const now = Math.floor(Date.now() / 1000);
  return windowSeconds - (now % windowSeconds);
}

async function limit(origin: string | null, checks: Array<[string, number, number]>) {
  for (const [bucket, windowSeconds, max] of checks) {
    const ok = await rpc("hit_rate_limit", { p_bucket: bucket, p_window_seconds: windowSeconds, p_limit: max });
    if (ok !== true) {
      const retry = secondsLeft(windowSeconds);
      return reply(origin, 429, { error: "rate_limited", endpoint: "explain", retry_after: retry }, { "Retry-After": String(retry) });
    }
  }
  return null;
}

// One OpenRouter call to one model. Errors carry a short code only (never the key or the response body).
async function callModel(model: string, facts: string) {
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${OPENROUTER_API_KEY}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "https://building-with-ai-f26.github.io/at3686-build1/",
      "X-Title": "Burst or Not",
    },
    body: JSON.stringify({
      model,
      max_tokens: MAX_TOKENS,
      // Reasoning off: with it on, hidden reasoning used up the token budget and the reply was empty.
      reasoning: { enabled: false },
      usage: { include: true },
      messages: [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: facts }],
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`openrouter ${response.status}`);
  const data = await response.json();
  const text = String(data?.choices?.[0]?.message?.content ?? "").replace(/\s+/g, " ").trim();
  if (!text) throw new Error(`openrouter empty (${model}, finish: ${String(data?.choices?.[0]?.finish_reason ?? "none").slice(0, 20)})`);
  return {
    model,
    text,
    tokensIn: data?.usage?.prompt_tokens ?? null,
    tokensOut: data?.usage?.completion_tokens ?? null,
    cost: typeof data?.usage?.cost === "number" ? data.usage.cost : null,
  };
}

// The pinned model first; if it fails (e.g. an empty reply), one try with the fallback model.
async function generate(facts: string) {
  try {
    return await callModel(MODEL, facts);
  } catch (e) {
    console.error("explain: primary model failed:", e instanceof Error ? e.message : "unknown");
    return await callModel(FALLBACK_MODEL, facts);
  }
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (origin && !ALLOWED_ORIGINS.has(origin)) return reply(origin, 403, { error: "origin_not_allowed" });
  if (req.method !== "POST") return reply(origin, 405, { error: "method_not_allowed" });
  if (!SUPABASE_URL || !SERVER_KEY || !IP_HASH_SALT || !OPENROUTER_API_KEY) return reply(origin, 500, { error: "not_configured" });

  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return reply(origin, 413, { error: "too_large" });

  try {
    // The IP limit runs before validation, so bad requests count too.
    const ip = await ipBucket(req);
    const ipLimited = await limit(origin, [[ip, HOUR, LIMITS.ipPerHour]]);
    if (ipLimited) return ipLimited;

    let body: unknown;
    try { body = JSON.parse(raw); } catch { body = null; }
    const { error, input } = validateInput(body);
    if (error) return reply(origin, 400, { error });

    const facts = buildFacts(input);
    const band = bandFor(input.index).name;
    const hash = await sha256(`${PROMPT_VERSION}\n${MODEL}\n${facts}`);

    // At most one generation per day per input set: return today's cached result.
    const [cached] = (await rpc("get_brief", { p_hash: hash })) ?? [];
    if (cached) {
      if (cached.brief) return reply(origin, 200, { ok: true, brief: cached.brief, cached: true, band, model: cached.model });
      return reply(origin, 422, { error: "brief_rejected", cached: true, reasons: cached.rejected_reasons });
    }

    const genLimited = await limit(origin, [
      [`${ip}:explain-gen`, DAY, LIMITS.generationsPerIpDay],
      ["explain:gen:all", DAY, LIMITS.generationsPerDay],
    ]);
    if (genLimited) return genLimited;

    let result;
    try { result = await generate(facts); } catch (e) {
      console.error("explain: generation failed:", e instanceof Error ? e.message : "unknown");
      return reply(origin, 502, { error: "generation_failed" });
    }
    const check = checkBrief(result.text, facts, input.driver);
    const passed = check.reasons.length === 0;
    await rpc("save_brief", {
      p_hash: hash, p_facts: facts, p_brief: passed ? result.text : null, p_rejected: passed ? null : check.reasons,
      p_model: result.model, p_prompt_version: PROMPT_VERSION, p_tokens_in: result.tokensIn, p_tokens_out: result.tokensOut, p_cost: result.cost,
    });
    if (passed) return reply(origin, 200, { ok: true, brief: result.text, cached: false, band, model: result.model, tokens_in: result.tokensIn, tokens_out: result.tokensOut, cost_usd: result.cost });
    // The rejected text is returned for the eval scorecard; the page never shows it.
    return reply(origin, 422, { error: "brief_rejected", cached: false, reasons: check.reasons, text: result.text, model: result.model, tokens_in: result.tokensIn, tokens_out: result.tokensOut, cost_usd: result.cost });
  } catch (error) {
    console.error("explain function error:", error instanceof Error ? error.message : "unknown");
    return reply(origin, 500, { error: "server_error" });
  }
});
