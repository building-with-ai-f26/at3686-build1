// "community" Edge Function: the ONLY way to write community data.
//
//   POST /community/watch  { visitor_id, tickers: ["NVDA", ...] }  → replace this visitor's watchlist
//   POST /community/vote   { visitor_id, choice: "burst" | "not" }  → today's vote (one per visitor per day)
//
// It validates input (tickers must be in the AI universe), rate-limits per
// visitor and per IP (HTTP 429 + Retry-After), and writes with the server key,
// which Supabase injects into the function's environment. That key never reaches
// the browser, the repo, or GitHub. The page reads aggregates separately through
// the public read functions (see the migration).
import { AI_TICKERS } from "./universe.js";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
// Newer projects use a "secret" key; older ones the service_role JWT. Supabase injects one.
const SERVER_KEY = Deno.env.get("SUPABASE_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const IP_HASH_SALT = Deno.env.get("IP_HASH_SALT") ?? "";

const ALLOWED_ORIGINS = new Set(["https://building-with-ai-f26.github.io", "http://localhost:8000"]);
const UNIVERSE = new Set(AI_TICKERS);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_BODY_BYTES = 2048;
const HOUR = 3600;
const DAY = 86400;

// Limits. Per visitor as planned; per IP raised because a whole class can share
// one campus IP (NYU), so the IP cap only stops floods, not normal use.
const LIMITS = {
  ipPerHour: 600,           // all requests from one IP
  watchPerVisitorHour: 20,  // watchlist syncs per visitor
  votePerVisitorDay: 3,     // vote attempts per visitor (the database allows 1 vote)
  votePerIpDay: 300,        // votes from one IP (shared campus networks)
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

// Call a database function with the server key (never exposed).
async function rpc(name: string, args: Record<string, unknown>) {
  const headers: Record<string, string> = { apikey: SERVER_KEY, "Content-Type": "application/json" };
  if (SERVER_KEY.startsWith("eyJ")) headers.Authorization = `Bearer ${SERVER_KEY}`; // legacy JWT keys
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, { method: "POST", headers, body: JSON.stringify(args) });
  if (!response.ok) throw new Error(`rpc ${name} failed (${response.status})`);
  const text = await response.text(); // void functions return an empty body
  return text ? JSON.parse(text) : null;
}

async function ipBucket(req: Request): Promise<string> {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${IP_HASH_SALT}:${ip}`));
  return `ip:${[...new Uint8Array(digest)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function secondsLeft(windowSeconds: number) {
  const now = Math.floor(Date.now() / 1000);
  return windowSeconds - (now % windowSeconds);
}

// Returns a 429 Response if any bucket is over its limit, otherwise null.
async function limit(origin: string | null, endpoint: string, checks: Array<[string, number, number]>) {
  for (const [bucket, windowSeconds, max] of checks) {
    const ok = await rpc("hit_rate_limit", { p_bucket: bucket, p_window_seconds: windowSeconds, p_limit: max });
    if (ok !== true) {
      const retry = secondsLeft(windowSeconds);
      return reply(origin, 429, { error: "rate_limited", endpoint, retry_after: retry }, { "Retry-After": String(retry) });
    }
  }
  return null;
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (origin && !ALLOWED_ORIGINS.has(origin)) return reply(origin, 403, { error: "origin_not_allowed" });
  if (req.method !== "POST") return reply(origin, 405, { error: "method_not_allowed" });
  if (!SUPABASE_URL || !SERVER_KEY || !IP_HASH_SALT) return reply(origin, 500, { error: "not_configured" });

  const route = new URL(req.url).pathname.split("/").pop();
  if (route !== "watch" && route !== "vote") return reply(origin, 404, { error: "not_found" });

  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return reply(origin, 413, { error: "too_large" });

  try {
    // Rate limits run before validation, so even bad requests count toward them.
    const ip = await ipBucket(req);
    let body: Record<string, unknown>;
    try { body = JSON.parse(raw); } catch { body = {}; }
    const visitor = typeof body.visitor_id === "string" && UUID.test(body.visitor_id) ? body.visitor_id.toLowerCase() : null;

    const ipLimited = await limit(origin, route, [[ip, HOUR, LIMITS.ipPerHour]]);
    if (ipLimited) return ipLimited;
    if (!visitor) return reply(origin, 400, { error: "invalid_visitor_id" });

    if (route === "watch") {
      const limited = await limit(origin, route, [[`v:${visitor}:watch`, HOUR, LIMITS.watchPerVisitorHour]]);
      if (limited) return limited;
      const list = Array.isArray(body.tickers) ? body.tickers : null;
      if (!list || list.length > UNIVERSE.size) return reply(origin, 400, { error: "invalid_tickers" });
      const tickers = [...new Set(list.map((t) => String(t).trim().toUpperCase()))];
      if (tickers.some((t) => !UNIVERSE.has(t))) return reply(origin, 400, { error: "ticker_not_in_ai_universe" });
      await rpc("sync_watchlist", { p_visitor: visitor, p_tickers: tickers });
      return reply(origin, 200, { ok: true, watching: tickers.length });
    }

    // route === "vote"
    const limited = await limit(origin, route, [
      [`v:${visitor}:vote`, DAY, LIMITS.votePerVisitorDay],
      [`${ip}:vote`, DAY, LIMITS.votePerIpDay],
    ]);
    if (limited) return limited;
    if (body.choice !== "burst" && body.choice !== "not") return reply(origin, 400, { error: "invalid_choice" });
    const [result] = await rpc("cast_vote", { p_visitor: visitor, p_choice: body.choice });
    return reply(origin, 200, { ok: true, already_voted: result.already_voted, total: result.total, burst_pct: result.burst_pct });
  } catch (error) {
    console.error("community function error:", error instanceof Error ? error.message : "unknown"); // no keys or IPs logged
    return reply(origin, 500, { error: "server_error" });
  }
});
