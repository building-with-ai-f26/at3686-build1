// "Capitol Hill AI trades" panel. Not part of the Burst Index.
//
// - The buys/sells chart reads ../data/congress-ai-summary.json: aggregates
//   built daily by scripts/update-congress-summary.mjs (no raw trade records,
//   per Bargo's terms).
// - Member search calls Bargo live from the visitor's own browser (no key, so
//   each visitor has Bargo's free per-day limit). Results are shown, never stored.
import { AI_TICKERS, CORE_TICKERS, AMOUNT_FILTERS, BARGO_API, normalizeName, partyFor, partyBucket } from "./congress-common.js";
import { escapeHtml } from "./signals.js";

// Rows per search. Without a key, Bargo allows 100 rows per network address per
// day, shared by everyone on the same Wi-Fi, so 10 rows ≈ 10 searches a day.
const SEARCH_LIMIT = 10;
const TRACKED = new Set(AI_TICKERS);
const PARTY_PLURAL = { Democrat: "Democrats", Republican: "Republicans", Independent: "Independents", Unknown: "Party unknown" };
const CHAMBER = { house: "House", senate: "Senate" };
const DAY_MS = 86400000;

// Member search input: 2–60 characters of letters (accents allowed), spaces,
// and . ' ’ - (e.g. "O'Rourke", "Wasserman Schultz"). Checked before any
// request, for both the search box and shared ?member= links.
export const QUERY_MAX = 60;
const NAME_PATTERN = /^[\p{L}][\p{L} .'’-]*$/u;

export function checkQuery(raw) {
  const query = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (query.length < 2) return { error: "Type at least 2 letters of a member's name." };
  if (query.length > QUERY_MAX) return { error: `Use ${QUERY_MAX} characters or fewer: a last name is enough.` };
  if (!NAME_PATTERN.test(query)) return { error: "Use letters only (spaces, periods, apostrophes, and hyphens are fine)." };
  return { query };
}

let partyLookup = { house: {}, senate: {} };
// Party bucket for a Bargo trade (used by the watchlist's "Who traded it?").
export const memberParty = (trade) => partyBucket(partyFor(trade, partyLookup));

// --- Trade-size filter ----------------------------------------------------------
// 0 = all sizes. Applies to the summary chart (precomputed counts in the summary
// file) and to member search results (filtered in the browser).
let minAmount = 0;
// Which stocks the panel covers: the Core 9 (default) or the whole AI universe.
let scope = "core";
const CORE_SET = new Set(CORE_TICKERS);
function scoped(summary) {
  if (scope === "universe" && summary.universe) return { ...summary, ...summary.universe, by_ticker: summary.by_ticker };
  return { ...summary, by_ticker: summary.by_ticker.filter((t) => CORE_SET.has(t.ticker)) };
}
const scopeLabel = () => (scope === "universe" ? `all ${AI_TICKERS.length} AI-universe stocks` : "the Core 9 AI stocks");
let lastResults = null; // { trades, callsLeft } from the latest search, re-shown when the filter changes
const SIZE_OPTIONS = [{ min: 0, label: "All sizes" }, ...AMOUNT_FILTERS];
const sizeLabel = () => SIZE_OPTIONS.find((o) => o.min === minAmount)?.label || "All sizes";
const fitsSize = (t) => !minAmount || Number(t.amount_low) >= minAmount;

function renderFilter(hasUniverse) {
  const scopeRow = hasUniverse
    ? `<div class="cg-filter">
      <span class="cg-filter-label">Stocks</span>
      <div class="ranges cg-filter-buttons" role="group" aria-label="Which stocks">${[["core", "Core 9"], ["universe", `All ${AI_TICKERS.length}`]].map(
        ([value, label]) => `<button type="button" data-scope="${value}" aria-pressed="${value === scope}">${label}</button>`
      ).join("")}</div>
    </div>`
    : "";
  return `${scopeRow}<div class="cg-filter">
      <span class="cg-filter-label">Trade size</span>
      <div class="ranges cg-filter-buttons" role="group" aria-label="Filter by disclosed trade size">${SIZE_OPTIONS.map(
        (o) => `<button type="button" data-min="${o.min}" aria-pressed="${o.min === minAmount}">${escapeHtml(o.label)}</button>`
      ).join("")}</div>
    </div>
    <p class="meta cg-filter-note">Amounts are disclosed as ranges (for example $15,001–$50,000), so a trade counts when the low end of its range meets the filter.</p>`;
}

// The summary as seen through the filter. Size-filtered data holds counts only
// (no amounts or tickers, so tiny groups can't be traced to one trade), so
// `filtered` tells the chart, notes, and tables to leave those parts out.
function viewFor(summary) {
  const f = minAmount && summary.amount_filters?.find((x) => x.min === minAmount);
  if (!f) return summary;
  const unknown = f.by_group.filter((g) => g.party === "Unknown").reduce((n, g) => n + g.buys + g.sells, 0);
  // Keep every group from the full view (with 0s), so the chart rows don't jump around.
  const byGroup = summary.by_group.map(({ chamber, party }) =>
    f.by_group.find((g) => g.chamber === chamber && g.party === party) || { chamber, party, buys: 0, sells: 0 });
  return { ...summary, filtered: true, by_group: byGroup, by_ticker: [],
    totals: { ...f.totals, exchanges: f.totals.trades - f.totals.buys - f.totals.sells, unmatched_party: unknown } };
}

const usd = (n) => `$${Math.round(n).toLocaleString("en-US")}`;
const range = (low, high, openEnded) => (openEnded ? `${usd(low)}+` : `${usd(low)}–${usd(high)}`);
const fmtDate = (iso, year = true) =>
  iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" }) : "–";

async function loadJson(path) {
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

// --- Summary chart -------------------------------------------------------

function groupLabel(g) {
  return `${CHAMBER[g.chamber] || g.chamber} · ${PARTY_PLURAL[g.party] || g.party}`;
}

// Diverging bars: sells grow left from the center line, buys grow right.
function renderChart(summary) {
  const order = ["house|Democrat", "house|Republican", "senate|Democrat", "senate|Republican"];
  const groups = [...summary.by_group].sort((a, b) => {
    const ia = order.indexOf(`${a.chamber}|${a.party}`);
    const ib = order.indexOf(`${b.chamber}|${b.party}`);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || groupLabel(a).localeCompare(groupLabel(b));
  });
  const max = Math.max(1, ...groups.flatMap((g) => [g.buys, g.sells]));
  const bar = (side, g) => {
    const count = side === "buy" ? g.buys : g.sells;
    const amount = summary.filtered ? "" : `, ${range(g[`${side}_amount_low`], g[`${side}_amount_high`], g.open_ended > 0)} disclosed`;
    const word = side === "buy" ? "purchase" : "sale";
    const label = `${groupLabel(g)}: ${count} ${word}${count === 1 ? "" : "s"}${amount}`;
    return `<div class="cg-half cg-${side}">
        <span class="cg-bar" style="width:${(count / max) * 100}%" tabindex="0" aria-label="${escapeHtml(label)}" data-tip="${escapeHtml(label)}"></span>
        <span class="cg-count">${count}</span>
      </div>`;
  };
  return `<div class="cg-legend" aria-hidden="true">
      <span><i class="cg-key cg-key-sell"></i>Sales</span><span><i class="cg-key cg-key-buy"></i>Purchases</span>
    </div>
    <div class="cg-chart" role="group" aria-label="Sales and purchases of AI stocks by chamber and party">
      ${groups.map((g) => `<div class="cg-row"><div class="cg-label">${escapeHtml(groupLabel(g))}</div>${bar("sell", g)}${bar("buy", g)}</div>`).join("")}
    </div>`;
}

function renderTables(summary) {
  if (summary.filtered) {
    const rows = summary.by_group.map((g) => `<tr><td>${escapeHtml(groupLabel(g))}</td><td>${g.buys}</td><td>${g.sells}</td></tr>`).join("");
    return `<details class="cg-tables"><summary>Show table</summary>
      <div class="table-scroll"><table><thead><tr><th>Group</th><th>Purchases</th><th>Sales</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="meta">With a size filter on, only counts are shown: no amounts or tickers, so small groups can't be traced to a single trade.</p>
    </details>`;
  }
  const groupRows = summary.by_group
    .map((g) => `<tr><td>${escapeHtml(groupLabel(g))}</td><td>${g.buys}</td><td>${g.sells}</td>
      <td>${range(g.buy_amount_low, g.buy_amount_high, false)}</td><td>${range(g.sell_amount_low, g.sell_amount_high, false)}</td></tr>`)
    .join("");
  const tickerRows = summary.by_ticker
    .map((t) => `<tr><td>${escapeHtml(t.ticker)}</td><td>${t.buys}</td><td>${t.sells}</td></tr>`)
    .join("");
  return `<details class="cg-tables"><summary>Show tables</summary>
      <div class="table-scroll"><table><thead><tr><th>Group</th><th>Purchases</th><th>Sales</th><th>Purchase amounts</th><th>Sale amounts</th></tr></thead><tbody>${groupRows}</tbody></table></div>
      <div class="table-scroll"><table><thead><tr><th>Ticker</th><th>Purchases</th><th>Sales</th></tr></thead><tbody>${tickerRows}</tbody></table></div>
    </details>`;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// One plain-English takeaway for the top of the panel, from the full (unfiltered) summary.
function renderTakeaway(summary) {
  const t = summary.totals;
  const sales = `<strong class="sales">${plural(t.sells, "sale")}</strong>`;
  const purchases = `<strong class="purchases">${plural(t.buys, "purchase")}</strong>`;
  const what = scopeLabel();
  let text = t.sells > t.buys
    ? `Over the last ~3 months, members of Congress sold more than they bought in ${what}: ${sales} vs. ${purchases}.`
    : t.buys > t.sells
      ? `Over the last ~3 months, members of Congress bought more than they sold in ${what}: ${purchases} vs. ${sales}.`
      : `Over the last ~3 months, members of Congress bought and sold ${what} evenly: ${purchases} and ${sales}.`;
  // The group behind most of the bigger side, if one group made at least half of it.
  const side = t.sells >= t.buys ? "sells" : "buys";
  const top = summary.by_group.filter((g) => g.party !== "Unknown").sort((a, b) => b[side] - a[side])[0];
  if (top && t[side] > 1 && top[side] * 2 >= t[side]) {
    text += ` ${CHAMBER[top.chamber] || ""} ${PARTY_PLURAL[top.party] || ""} made ${top[side]} of the ${plural(t[side], side === "sells" ? "sale" : "purchase")}.`;
  }
  // Large trades (low end of the disclosed range ≥ $15,001).
  const large = summary.amount_filters?.find((f) => f.min === AMOUNT_FILTERS[0].min)?.totals;
  if (large?.trades) {
    const n = large.trades;
    if (large.sells === n) text += n === 1 ? " The only disclosed trade of $15K or more was a sale." : ` Every disclosed trade of $15K or more (${n}) was a sale.`;
    else if (large.buys === n) text += n === 1 ? " The only disclosed trade of $15K or more was a purchase." : ` Every disclosed trade of $15K or more (${n}) was a purchase.`;
    else text += ` Of the ${n} disclosed trades of $15K or more, ${large.sells} ${large.sells === 1 ? "was a sale" : "were sales"}.`;
  }
  return text;
}

function renderTotals(summary) {
  const t = summary.totals;
  const allBuys = summary.by_group.reduce((s, g) => [s[0] + g.buy_amount_low, s[1] + g.buy_amount_high], [0, 0]);
  const allSells = summary.by_group.reduce((s, g) => [s[0] + g.sell_amount_low, s[1] + g.sell_amount_high], [0, 0]);
  return `<p class="cg-totals">${summary.filtered ? `Trades of <strong>${escapeHtml(sizeLabel())}</strong>: ` : ""}<strong>${t.trades}</strong> disclosed trade${t.trades === 1 ? "" : "s"}: <strong>${plural(t.buys, "purchase")}</strong>, <strong>${plural(t.sells, "sale")}</strong>${t.exchanges ? `, ${plural(t.exchanges, "exchange")}` : ""}.${
      summary.filtered ? "" : `
      Disclosed amounts: purchases ${usd(allBuys[0])}–${usd(allBuys[1])}, sales ${usd(allSells[0])}–${usd(allSells[1])}.`}</p>`;
}

// Caveats for the collapsed "About this data" section.
function renderAbout(summary) {
  const t = summary.totals;
  const lag = summary.disclosure_lag_days;
  return `<ul class="cg-notes">
      <li><strong>Up to 45 days late by law.</strong> Members have up to 45 days to disclose a trade, so recent trades may not appear yet.${
        Number.isFinite(lag.median) ? ` In this data the median gap from trade to disclosure was ${Math.round(lag.median)} days (longest ${Math.round(lag.max)}).` : ""}
        Trades from ${fmtDate(summary.window.first_transaction, false)} to ${fmtDate(summary.window.last_transaction)}; latest disclosure ${fmtDate(summary.window.last_disclosure)}.</li>
      <li><strong>Amounts are ranges.</strong> Members report a bracket (for example $1,001–$15,000), not an exact amount, so totals are ranges too.</li>
      ${t.unmatched_party ? `<li>${t.unmatched_party} trade${t.unmatched_party === 1 ? "" : "s"} couldn't be matched to a party (for example, members no longer in Congress) and ${t.unmatched_party === 1 ? "is" : "are"} shown as "Party unknown".</li>` : ""}
      <li>Updated daily from official House and Senate disclosures, collected by Bargo. Tickers in this view: ${(summary.tickers || AI_TICKERS).join(", ")}.</li>
    </ul>`;
}

// --- Member search (live) --------------------------------------------------

function searchMessage(text) {
  return `<p class="meta cg-message">${escapeHtml(text)}</p>`;
}

function renderResults(trades) {
  const byMember = new Map();
  for (const t of trades) {
    if (!byMember.has(t.member_slug)) byMember.set(t.member_slug, { info: t, ai: [], other: 0 });
    const entry = byMember.get(t.member_slug);
    if (TRACKED.has(t.ticker)) entry.ai.push(t);
    else entry.other += 1;
  }
  const blocks = [...byMember.values()].map(({ info, ai, other }) => {
    const party = partyBucket(partyFor(info, partyLookup));
    const heading = `${escapeHtml(info.member)} <span class="meta">${CHAMBER[info.chamber] || ""} · ${escapeHtml(info.state || "")} · ${party === "Unknown" ? "Party unknown" : party}</span>`;
    if (ai.length === 0) {
      return `<div class="cg-member"><div class="cg-member-name">${heading}</div>
        <p class="meta">No trades in the tracked AI stocks among the ${other} recent disclosures returned.</p></div>`;
    }
    const shown = ai.filter(fitsSize);
    const hidden = ai.length - shown.length;
    if (shown.length === 0) {
      return `<div class="cg-member"><div class="cg-member-name">${heading}</div>
        <p class="meta">${ai.length} AI-stock trade${ai.length === 1 ? "" : "s"} found, none of ${escapeHtml(sizeLabel())}. Choose "All sizes" to see ${ai.length === 1 ? "it" : "them"}.</p></div>`;
    }
    const rows = shown.map((t) => {
      const side = t.type === "purchase" ? "Buy" : t.type === "sale" ? "Sell" : "Exchange";
      const lag = Math.round((Date.parse(t.disclosure_date) - Date.parse(t.transaction_date)) / DAY_MS);
      return `<tr><td>${escapeHtml(t.ticker)}</td><td><i class="cg-key cg-key-${side.toLowerCase()}"></i>${side}</td><td>${escapeHtml(t.amount_range || "")}</td>
        <td>${fmtDate(t.transaction_date)}</td><td>${fmtDate(t.disclosure_date)}</td><td>${Number.isFinite(lag) ? lag : "–"}</td></tr>`;
    }).join("");
    return `<div class="cg-member"><div class="cg-member-name">${heading}</div>
      <div class="table-scroll"><table><thead><tr><th>Ticker</th><th>Type</th><th>Amount (range)</th><th>Traded</th><th>Disclosed</th><th>Days late</th></tr></thead><tbody>${rows}</tbody></table></div>
      ${hidden ? `<p class="meta">${hidden} smaller AI-stock trade${hidden === 1 ? "" : "s"} hidden by the ${escapeHtml(sizeLabel())} filter.</p>` : ""}
      ${other ? `<p class="meta">Plus ${other} trade${other === 1 ? "" : "s"} in other stocks (not shown).</p>` : ""}</div>`;
  });
  return blocks.join("");
}

function showResults(resultsEl) {
  const { trades, callsLeft, fromCache } = lastResults;
  const left = SESSION_SEARCH_CAP - liveSearchesUsed();
  resultsEl.innerHTML = renderResults(trades) +
    `<p class="meta">${fromCache ? "From your earlier search on this visit (no new lookup):" : "Live from Bargo:"} the ${SEARCH_LIMIT} most recent disclosed trades for matching members (free limit), last 3 months.${
      !fromCache && Number.isFinite(callsLeft) ? ` Bargo's free lookups left today: ${callsLeft}.` : ""} Live searches left on this visit: ${Math.max(0, left)} of ${SESSION_SEARCH_CAP}.</p>`;
}

// --- Courtesy throttles (client-side only; see SECURITY.md) -------------------
// Protect Bargo's free quota (shared by everyone on the same network): at most
// SESSION_SEARCH_CAP live lookups per browser session, repeat queries answered
// from memory, and rapid submits collapsed by a short debounce. Results are kept
// in memory only (never written to storage); only the lookup COUNT is saved in
// sessionStorage, so reloading the page doesn't reset it.
const SESSION_SEARCH_CAP = 10;
export const SEARCH_DEBOUNCE_MS = 500;
const COUNT_KEY = "burst-or-not:bargo-searches";
const searchCache = new Map();
let memoryCount = 0;
export const queryKey = (query) => normalizeName(query).join(" ");

function liveSearchesUsed() {
  try {
    return Number(sessionStorage.getItem(COUNT_KEY)) || 0;
  } catch {
    return memoryCount;
  }
}

function countLiveSearch() {
  memoryCount = liveSearchesUsed() + 1;
  try {
    sessionStorage.setItem(COUNT_KEY, String(memoryCount));
  } catch { /* storage blocked: the in-memory count still applies */ }
}

// --- Spelling help -----------------------------------------------------------
// ../data/members.json lists current members of Congress (public-domain
// congress-legislators data, written by the daily script). A query that matches
// nobody gets "Did you mean…?" suggestions BEFORE calling Bargo, so typos don't
// use up a free lookup.
let members = [];

function prepareMembers(list) {
  return list.map((m) => ({ ...m, tokens: normalizeName([m.name, m.first, m.nickname, m.last].filter(Boolean).join(" ")), lastKey: normalizeName(m.last).join(" ") }));
}

// Every word typed must start a word of the member's name ("cruz", "ted cru").
function findMembers(query) {
  const words = normalizeName(query);
  return words.length ? members.filter((m) => words.every((w) => m.tokens.some((t) => t.startsWith(w)))) : [];
}

function editDistance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = temp;
    }
  }
  return row[b.length];
}

// Closest names to the last word typed: up to 1 typo for short words, 2 for
// words of 5+ letters (e.g. "Cruse" → Cruz).
function suggestMembers(query) {
  const words = normalizeName(query);
  const word = words[words.length - 1] || "";
  if (word.length < 3) return [];
  const limit = word.length >= 5 ? 2 : 1;
  return members
    .map((m) => ({ m, d: Math.min(editDistance(word, m.lastKey), ...m.tokens.map((t) => editDistance(word, t))) }))
    .filter((x) => x.d <= limit)
    .sort((a, b) => a.d - b.d || (a.m.chamber === "senate" ? -1 : 1) - (b.m.chamber === "senate" ? -1 : 1) || a.m.name.localeCompare(b.m.name))
    .slice(0, 4)
    .map((x) => x.m);
}

const memberLabel = (m) => `${m.chamber === "senate" ? "Sen." : "Rep."} ${m.name} (${(m.party || "?").charAt(0)}-${m.state})`;

// One live Bargo lookup from the visitor's browser (member search and the
// watchlist's "who traded it?"), under the shared per-session cap.
// Returns { trades, callsLeft, rowsLeft } or { error: "message for the visitor" }.
export async function bargoLookup(params) {
  if (liveSearchesUsed() >= SESSION_SEARCH_CAP) {
    window.posthog?.capture("search_limit_hit", { cap: SESSION_SEARCH_CAP });
    return { error: `Search limit reached: this page allows ${SESSION_SEARCH_CAP} live searches per visit to protect Bargo's free quota. Try again later.` };
  }
  countLiveSearch();
  const query = Object.entries({ ...params, limit: SEARCH_LIMIT }).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
  let response;
  try {
    response = await fetch(`${BARGO_API}/trades?${query}`, { signal: AbortSignal.timeout(15000) });
  } catch {
    return { error: "Couldn't reach Bargo. Check your connection and try again." };
  }
  // A missing header means "unknown", not 0: Number(null) is 0, which used to
  // show "You've used today's free lookups" whenever the browser couldn't read
  // Bargo's rate-limit headers.
  const header = (name) => { const v = response.headers.get(name); return v === null || v.trim() === "" ? NaN : Number(v); };
  const rowsLeft = header("x-ratelimit-rows-remaining");
  const callsLeft = header("x-ratelimit-remaining");
  const quotaMessage = "You've used today's free lookups from Bargo. Try again tomorrow.";
  if (response.status === 429 || (response.ok && callsLeft === 0)) return { error: quotaMessage };
  if (!response.ok) return { error: `Bargo returned an error (HTTP ${response.status}). Try again later.` };
  const { trades = [] } = await response.json();
  // Bargo answers an empty list (not an error) when the row quota runs out.
  if (trades.length === 0 && Number.isFinite(rowsLeft) && rowsLeft < SEARCH_LIMIT) return { error: quotaMessage };
  return { trades, callsLeft, rowsLeft };
}

async function search(query, resultsEl, { skipCheck = false } = {}) {
  lastResults = null;
  const known = members.length ? findMembers(query) : [];
  if (members.length && !skipCheck && known.length === 0) {
    const suggestions = suggestMembers(query);
    if (suggestions.length) {
      resultsEl.innerHTML = `<div class="cg-suggest"><p class="meta">No current member of Congress matches "${escapeHtml(query)}". Did you mean:</p>
        <div class="cg-suggest-list">${suggestions.map((m) => `<button type="button" class="refresh" data-search="${escapeHtml(m.last)}">${escapeHtml(memberLabel(m))}</button>`).join("")}</div>
        <p class="meta"><button type="button" class="link-button" data-anyway="${escapeHtml(query)}">Search Bargo for "${escapeHtml(query)}" anyway</button> (for example, a former member)</p></div>`;
      return { members: 0, ai: 0, other: 0, suggestions: suggestions.length };
    }
  }
  // Same query earlier in this session: show the saved answer, no new lookup.
  const key = queryKey(query);
  let fromCache = searchCache.has(key);
  let data = searchCache.get(key);
  if (!data) {
    resultsEl.innerHTML = searchMessage("Searching Bargo…");
    const result = await bargoLookup({ member: query });
    if (result.error) {
      resultsEl.innerHTML = searchMessage(result.error);
      return null;
    }
    data = result;
    searchCache.set(key, data);
    fromCache = false;
  }
  const { trades, callsLeft } = data;
  if (trades.length === 0) {
    const names = known.slice(0, 3).map(memberLabel).join(", ") + (known.length > 3 ? `, and ${known.length - 3} more` : "");
    resultsEl.innerHTML = searchMessage(
      known.length
          ? `Found ${names} in Congress, but Bargo has no disclosed trades for "${query}" in the last 3 months. Many members, especially senators, rarely trade.`
          : `No disclosed trades in the last 3 months for members matching "${query}". Check the spelling; a last name works best.`
    );
    return { members: 0, ai: 0, other: 0 };
  }
  lastResults = { trades, callsLeft, fromCache };
  showResults(resultsEl);
  const ai = trades.filter((t) => TRACKED.has(t.ticker)).length;
  return { members: new Set(trades.map((t) => t.member_slug)).size, ai, other: trades.length - ai };
}

// --- Setup -------------------------------------------------------------------

export async function initCongressPanel() {
  const summaryEl = document.getElementById("cg-summary");
  const form = document.getElementById("cg-search");
  const input = document.getElementById("cg-query");
  const resultsEl = document.getElementById("cg-results");

  const [summaryResult, lookupResult, membersResult] = await Promise.allSettled([
    loadJson("../data/congress-ai-summary.json"),
    loadJson("../data/party-lookup.json"),
    loadJson("../data/members.json"),
  ]);
  if (lookupResult.status === "fulfilled") partyLookup = lookupResult.value;
  if (membersResult.status === "fulfilled" && Array.isArray(membersResult.value.members)) members = prepareMembers(membersResult.value.members);
  if (summaryResult.status === "fulfilled" && summaryResult.value.by_group?.length) {
    const full = summaryResult.value;
    const filterEl = document.getElementById("cg-filter");
    const takeawayEl = document.getElementById("cg-takeaway");
    const renderSummary = () => {
      const summary = scoped(full);
      takeawayEl.innerHTML = renderTakeaway(summary);
      takeawayEl.hidden = false;
      document.getElementById("cg-about-notes").innerHTML = renderAbout(summary);
      const view = viewFor(summary);
      summaryEl.innerHTML = (view.totals.trades
        ? renderChart(view)
        : searchMessage(`No disclosed AI-stock trades of ${sizeLabel()} in this window.`)) + renderTotals(view) + renderTables(view);
    };
    renderSummary();
    // The filter needs the precomputed size counts, so it only appears when the summary has them.
    if (full.amount_filters?.length) {
      const hasUniverse = Boolean(full.universe?.by_group);
      filterEl.innerHTML = renderFilter(hasUniverse);
      filterEl.hidden = false;
      filterEl.addEventListener("click", (event) => {
        const scopeButton = event.target.closest("button[data-scope]");
        if (scopeButton && scopeButton.dataset.scope !== scope) {
          scope = scopeButton.dataset.scope === "universe" ? "universe" : "core";
          filterEl.innerHTML = renderFilter(hasUniverse);
          renderSummary();
          window.posthog?.capture("congress_scope_changed", { scope });
          return;
        }
        const button = event.target.closest("button[data-min]");
        if (!button || Number(button.dataset.min) === minAmount) return;
        minAmount = Number(button.dataset.min);
        filterEl.innerHTML = renderFilter(hasUniverse);
        renderSummary();
        if (lastResults) showResults(resultsEl);
        window.posthog?.capture("congress_amount_filter", { min_amount: minAmount, label: sizeLabel() });
      });
    }
  } else {
    summaryEl.innerHTML = searchMessage("The sales vs. purchases summary isn't available yet. It updates once a day. Member search below works now.");
  }

  // Skip a search identical to the one already on screen (same words, same mode).
  let shownKey = null;
  const run = async (query, options = {}) => {
    const key = `${queryKey(query)}|${options.skipCheck ? "anyway" : "checked"}`;
    if (key === shownKey) return;
    shownKey = null;
    const button = form.querySelector("button");
    button.disabled = true;
    const outcome = await search(query, resultsEl, options);
    button.disabled = false;
    // Shareable link: the search lives in the address bar (?member=...).
    const url = new URL(window.location.href);
    url.searchParams.set("member", query);
    history.replaceState(null, "", url);
    if (outcome) {
      shownKey = key; // only a successful answer counts as "on screen"; errors can be retried
      window.posthog?.capture("congress_search", { members_matched: outcome.members, ai_trades: outcome.ai, other_trades: outcome.other, suggestions_shown: outcome.suggestions || 0 });
    }
  };

  // Debounce: rapid Enter presses / clicks within SEARCH_DEBOUNCE_MS become one search.
  let debounceTimer;
  const schedule = (query, options) => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => run(query, options), SEARCH_DEBOUNCE_MS);
  };

  // "Did you mean" buttons search that member's last name; "anyway" skips the check.
  resultsEl.addEventListener("click", (event) => {
    const pick = event.target.closest("button[data-search], button[data-anyway]");
    if (!pick) return;
    const anyway = pick.hasAttribute("data-anyway");
    input.value = anyway ? pick.dataset.anyway : pick.dataset.search;
    schedule(input.value, { skipCheck: anyway });
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const { query, error } = checkQuery(input.value);
    if (error) {
      resultsEl.innerHTML = searchMessage(error);
      shownKey = null;
      return;
    }
    input.value = query;
    schedule(query);
  });

  // A shared link (?member=...) only runs a search if it passes the same check.
  const shared = new URL(window.location.href).searchParams.get("member");
  if (shared) {
    const { query } = checkQuery(shared);
    if (query) {
      input.value = query;
      run(query);
    }
  }
}
