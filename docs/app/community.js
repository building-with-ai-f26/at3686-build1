// Community features: watch counts on the watchlist and the daily "Burst or Not?" crowd vote.
//
// - KILL SWITCH: if COMMUNITY.enabled is false (docs/app/config.js), nothing here
//   renders and no request is ever sent to Supabase.
// - FAIL CLOSED: if Supabase can't be reached, the community UI stays hidden and
//   the rest of the app works.
// - Reads: aggregate-only database functions, with the public key.
// - Writes: only through the "community" Edge Function (validation, dedupe, rate
//   limits). The browser never writes to a table.
// - Identity: a random visitor ID kept in this browser's storage. Nothing personal.
import { COMMUNITY } from "./config.js";
import { checkTicker } from "./congress-common.js";

export const communityEnabled = Boolean(COMMUNITY.enabled && COMMUNITY.url && COMMUNITY.publicKey);

const VISITOR_KEY = "burst-or-not:visitor";
const VOTE_KEY = "burst-or-not:crowd-vote"; // { day, choice, total, burst_pct } of this browser's vote
const TIMEOUT_MS = 8000;
let memoryVisitor = null;

function store(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked: fine for this visit */ }
}
function load(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

export function visitorId() {
  const saved = load(VISITOR_KEY);
  if (typeof saved === "string" && /^[0-9a-f-]{36}$/.test(saved)) return saved;
  memoryVisitor ||= crypto.randomUUID();
  store(VISITOR_KEY, memoryVisitor);
  return memoryVisitor;
}

// Public aggregate read (database function), e.g. read("crowd_today").
async function read(name, args = {}) {
  const response = await fetch(`${COMMUNITY.url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: COMMUNITY.publicKey, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`read ${name}: HTTP ${response.status}`);
  return response.json();
}

// Write through the Edge Function. Returns { status, data, retryAfter }.
async function write(route, body) {
  const response = await fetch(`${COMMUNITY.url}/functions/v1/community/${route}`, {
    method: "POST",
    headers: { apikey: COMMUNITY.publicKey, "Content-Type": "application/json" },
    body: JSON.stringify({ visitor_id: visitorId(), ...body }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  let data = null;
  try { data = await response.json(); } catch { /* empty body */ }
  const retryAfter = Number(response.headers.get("Retry-After")) || null;
  if (response.status === 429) window.posthog?.capture("rate_limit_hit", { endpoint: route });
  return { status: response.status, data, retryAfter };
}

const minutes = (seconds) => Math.max(1, Math.ceil((seconds || 60) / 60));
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const votesBucket = (n) => (n < 5 ? "<5" : n < 20 ? "5–19" : "20+");

// --- Watch counts --------------------------------------------------------------

let syncTimer;
// Send this visitor's watchlist (debounced). Only universe tickers are sent.
export function syncWatchlist(tickers, onResult) {
  if (!communityEnabled) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    try {
      const clean = tickers.map(checkTicker).filter(Boolean);
      const result = await write("watch", { tickers: clean });
      onResult?.(result);
    } catch { /* offline or Supabase down: counts just won't update */ }
  }, 1500);
}

// { counts: Map(ticker → watchers, 3+ only), top: [{ ticker, watchers }] } or null on failure.
export async function loadWatchCounts() {
  if (!communityEnabled) return null;
  try {
    const [counts, top] = await Promise.all([read("watch_counts"), read("most_watched_week", { p_limit: 5 })]);
    return { counts: new Map(counts.map((r) => [r.ticker, r.watchers])), top };
  } catch {
    return null;
  }
}

// --- Crowd vote (gauge card) -----------------------------------------------------

let crowd = null; // { total, burst_pct, vote_day } from the server
let viewedLogged = false;

function modelText() {
  const value = document.getElementById("value")?.textContent || "–";
  const band = document.getElementById("band-name")?.textContent || "";
  const n = Number(value);
  return Number.isFinite(n) ? `Model: ${Math.round(n)} (${band})` : "Model: –";
}

function renderCrowd(message = "") {
  const box = document.getElementById("crowd");
  if (!box || !crowd) return;
  const mine = load(VOTE_KEY);
  const votedToday = mine && mine.day === crowd.vote_day;
  // Results: shown once there are 5+ votes today, or to someone who has voted
  // (using the result returned to them when they voted, if the public total is under 5).
  const total = Number.isFinite(crowd.burst_pct) ? crowd.total : votedToday ? mine.total : crowd.total;
  const pct = Number.isFinite(crowd.burst_pct) ? crowd.burst_pct : votedToday ? mine.burst_pct : null;
  const showResults = Number.isFinite(pct) && (votedToday || crowd.total >= 5);

  box.querySelector(".crowd-buttons").hidden = votedToday;
  const result = box.querySelector(".crowd-result");
  if (showResults) {
    result.innerHTML = `<strong>${modelText()}.</strong> <strong>Crowd: ${pct}% say Burst</strong> <span class="meta">(${plural(total, "vote")} today${
      votedToday ? `; you voted ${mine.choice === "burst" ? "Burst" : "Not"}` : ""})</span>`;
    if (!viewedLogged) {
      viewedLogged = true;
      window.posthog?.capture("crowd_results_viewed", { votes_bucket: votesBucket(total), voted: Boolean(votedToday) });
    }
  } else {
    result.innerHTML = `<span class="meta">Vote to see today's result (${plural(crowd.total, "vote")} so far; results show to everyone at 5).</span>`;
  }
  box.querySelector(".crowd-message").textContent = message;
}

async function vote(choice) {
  const box = document.getElementById("crowd");
  for (const b of box.querySelectorAll("[data-vote]")) b.disabled = true;
  let message = "";
  try {
    const { status, data, retryAfter } = await write("vote", { choice });
    if (status === 200 && data?.ok) {
      store(VOTE_KEY, { day: crowd.vote_day, choice, total: data.total, burst_pct: data.burst_pct });
      crowd = { ...crowd, total: data.total, burst_pct: data.total >= 5 ? data.burst_pct : crowd.burst_pct };
      if (data.already_voted) message = "You've already voted today. Come back tomorrow.";
      else window.posthog?.capture("crowd_vote_cast", { choice });
    } else if (status === 429) {
      message = `Too many votes from this device or network right now. Try again in about ${plural(minutes(retryAfter), "minute")}.`;
    } else {
      message = "Your vote couldn't be saved. Try again later.";
    }
  } catch {
    message = "Couldn't reach the vote server. Try again later.";
  }
  for (const b of box.querySelectorAll("[data-vote]")) b.disabled = false;
  renderCrowd(message);
}

// Called once after the first render of the index.
export async function initCrowd() {
  const box = document.getElementById("crowd");
  if (!communityEnabled || !box) return;
  try {
    const [today] = await read("crowd_today");
    if (!today) return;
    crowd = today;
  } catch {
    return; // fail closed: the box stays hidden
  }
  box.addEventListener("click", (event) => {
    const button = event.target.closest("[data-vote]");
    if (button && (button.dataset.vote === "burst" || button.dataset.vote === "not")) vote(button.dataset.vote);
  });
  box.hidden = false;
  renderCrowd();
}

// Keep "Model: X (band)" in step with the headline after refreshes and range changes.
export function refreshCrowdModel() {
  if (crowd) renderCrowd(document.querySelector("#crowd .crowd-message")?.textContent || "");
}
