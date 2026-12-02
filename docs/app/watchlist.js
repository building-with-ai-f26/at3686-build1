// "Your watchlist" view (app/#watchlist): pick stocks from the curated AI universe
// and see their disclosed Capitol Hill trades.
//
// - Only tickers in AI_UNIVERSE are accepted (checkTicker), from the picker,
//   shared links (?watch=NVDA,AMD), and browser storage alike.
// - The list is saved in this browser only (localStorage): no account, no server.
// - Per-ticker numbers come from the daily summary (aggregates only). "Who traded
//   it?" asks Bargo live from the visitor's browser and counts against the same
//   10-lookups-per-session cap as member search. No performance rankings.
import { AI_UNIVERSE, UNIVERSE_GROUPS, CORE_TICKERS, checkTicker } from "./congress-common.js";
import { bargoLookup, memberParty } from "./congress.js";
import { escapeHtml } from "./signals.js";
import { communityEnabled, syncWatchlist, loadWatchCounts } from "./community.js";

const STORAGE_KEY = "burst-or-not:watchlist";
const INPUT_MAX = 30;
const INPUT_PATTERN = /^[A-Za-z0-9 .&()'-]*$/;
const BY_TICKER = new Map(AI_UNIVERSE.map((t) => [t.ticker, t]));
const CHAMBER = { house: "Rep.", senate: "Sen." };

let watchlist = [];
let tickerStats = new Map(); // ticker → { buys, sells, amounts } from the daily summary
let summaryLoaded = false;
const lookupCache = new Map(); // ticker → Bargo answer, kept in memory for this visit only

// Community watch counts (only when the kill switch in config.js is on).
// A browser counts as "watching" only after its visitor has changed the list
// at least once (the Core 9 default isn't a choice), so defaults don't inflate counts.
const CHOSEN_KEY = "burst-or-not:watchlist-chosen";
const SYNCED_KEY = "burst-or-not:watch-synced"; // date of the last daily re-sync
let community = null; // { counts: Map, top: [...] } or null (off, failed, or not loaded yet)
let communityNote = "";

const usd = (n) => `$${Math.round(n).toLocaleString("en-US")}`;
const range = (low, high) => (low || high ? `${usd(low)}–${usd(high)}` : "–");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// --- Storage (per-browser convenience; works without it) ----------------------

// Keep only valid, unique universe tickers, in universe order.
function clean(list) {
  const wanted = new Set((Array.isArray(list) ? list : []).map(checkTicker).filter(Boolean));
  return AI_UNIVERSE.map((t) => t.ticker).filter((t) => wanted.has(t));
}

function loadList() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored !== null) return clean(JSON.parse(stored));
  } catch { /* storage blocked or corrupt: fall back to the default */ }
  return [...CORE_TICKERS];
}

function saveList() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(watchlist));
  } catch { /* storage blocked: the list still works for this visit */ }
}

function setList(next, reason) {
  const before = watchlist.join(",");
  watchlist = clean(next);
  saveList();
  render();
  if (watchlist.join(",") !== before) {
    window.posthog?.capture("watchlist_changed", { count: watchlist.length, tickers: watchlist, reason });
    try { localStorage.setItem(CHOSEN_KEY, "1"); } catch { /* fine */ }
    syncWatchlist(watchlist, afterSync);
  }
}

// --- Community watch counts ----------------------------------------------------------

function afterSync({ status, retryAfter }) {
  if (status === 429) {
    const mins = Math.max(1, Math.ceil((retryAfter || 60) / 60));
    communityNote = `Too many watchlist changes for now. Your list is saved in this browser; community counts will catch up in about ${mins} minute${mins === 1 ? "" : "s"}.`;
    renderCommunity();
  } else if (status === 200) {
    communityNote = "";
    refreshCounts();
  }
}

async function refreshCounts() {
  const loaded = await loadWatchCounts();
  if (!loaded) return; // fail closed: community bits stay hidden
  community = loaded;
  renderTable();
  renderCommunity();
}

function renderCommunity() {
  const box = el("wl-community");
  if (!communityEnabled || !community) { box.hidden = true; return; }
  const top = community.top.length
    ? `<ol class="wl-top">${community.top.map((t) => `<li><b>${t.ticker}</b> <span class="meta">${escapeHtml(BY_TICKER.get(t.ticker)?.name || "")}</span> · ${t.watchers} watching</li>`).join("")}</ol>`
    : `<p class="meta">No stock has 3 or more watchers this week yet. Be one of the first: add stocks to your watchlist.</p>`;
  box.innerHTML = `<h2 class="view-title">Most watched this week</h2>
    <p class="meta">Visitors who changed their watchlist in the last 7 days. Counts appear once a stock has 3+ watchers; anonymous, no accounts.</p>
    ${top}${communityNote ? `<p class="wl-community-note">${escapeHtml(communityNote)}</p>` : ""}`;
  box.hidden = false;
}

// On opening the watchlist: re-confirm a chosen list once a day (keeps it in
// "this week"), then load the counts.
async function openCommunity() {
  if (!communityEnabled) return;
  let chosen = false;
  let synced = null;
  try { chosen = localStorage.getItem(CHOSEN_KEY) === "1"; synced = localStorage.getItem(SYNCED_KEY); } catch { /* fine */ }
  const today = new Date().toISOString().slice(0, 10);
  if (chosen && synced !== today) {
    try { localStorage.setItem(SYNCED_KEY, today); } catch { /* fine */ }
    syncWatchlist(watchlist, afterSync);
  }
  await refreshCounts();
  if (community) window.posthog?.capture("community_watch_viewed", { tickers_shown: watchlist.filter((t) => community.counts.has(t)).length, top_shown: community.top.length });
}

// --- Rendering ------------------------------------------------------------------

function el(id) {
  return document.getElementById(id);
}

function message(text) {
  el("wl-message").textContent = text;
}

function renderChips() {
  el("wl-chips").innerHTML = watchlist.length
    ? watchlist.map((t) => `<button type="button" class="wl-chip" data-remove="${t}" aria-label="Remove ${t}">${t}<span aria-hidden="true">×</span></button>`).join("")
    : `<p class="meta">Your watchlist is empty. Add a stock above, or pick from the AI universe below.</p>`;
  el("wl-count").textContent = `${watchlist.length} of ${AI_UNIVERSE.length}`;
  const share = new URL(window.location.href);
  share.search = watchlist.length ? `?watch=${watchlist.join(",")}` : "";
  share.hash = "watchlist";
  el("wl-share").href = share.href;
}

function renderUniverse() {
  const groups = Object.entries(UNIVERSE_GROUPS).map(([group, label]) => {
    const chips = AI_UNIVERSE.filter((t) => t.group === group).map((t) => {
      const on = watchlist.includes(t.ticker);
      return `<button type="button" class="wl-pick" data-toggle="${t.ticker}" aria-pressed="${on}" title="${escapeHtml(t.name)}">${t.ticker}</button>`;
    }).join("");
    return `<div class="wl-group"><h3>${escapeHtml(label)}</h3><div class="wl-picks">${chips}</div></div>`;
  });
  el("wl-universe").innerHTML = groups.join("");
}

function renderTable() {
  if (!summaryLoaded) {
    el("wl-table").innerHTML = `<p class="meta">Loading the daily Capitol Hill summary…</p>`;
    return;
  }
  if (!watchlist.length) {
    el("wl-table").innerHTML = `<p class="meta">Add stocks to see their disclosed trades.</p>`;
    return;
  }
  const rows = watchlist.map((ticker) => {
    const info = BY_TICKER.get(ticker);
    const s = tickerStats.get(ticker);
    const counts = s
      ? `<td class="num-cell"><span class="buy-n">${s.buys}</span></td><td class="num-cell"><span class="sell-n">${s.sells}</span></td>
         <td class="amt">${range(s.buy_amount_low, s.buy_amount_high)}</td><td class="amt">${range(s.sell_amount_low, s.sell_amount_high)}</td>`
      : `<td class="num-cell">0</td><td class="num-cell">0</td><td class="amt" colspan="2"><span class="meta">No disclosed trades</span></td>`;
    const watchers = community?.counts.get(ticker);
    const watching = community ? `<span class="wl-watchers">${watchers ? `${watchers} watching` : "Be one of the first to watch"}</span>` : "";
    return `<tr><th scope="row"><span class="wl-ticker">${ticker}</span><span class="wl-name">${escapeHtml(info.name)}</span>${watching}
      <button type="button" class="link-button wl-who" data-who="${ticker}">Who traded it?</button></th>${counts}</tr>`;
  }).join("");
  el("wl-table").innerHTML = `<div class="table-scroll"><table class="wl-table">
    <thead><tr><th>Stock</th><th>Purchases</th><th>Sales</th><th>Purchase amounts</th><th>Sale amounts</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

function render() {
  renderChips();
  renderUniverse();
  renderTable();
}

// --- Picker -----------------------------------------------------------------------

function matches(text) {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  return AI_UNIVERSE.filter((t) => t.ticker.toLowerCase().startsWith(q) || t.name.toLowerCase().includes(q)).slice(0, 6);
}

function renderSuggestions() {
  const text = el("wl-input").value;
  const list = INPUT_PATTERN.test(text) ? matches(text) : [];
  el("wl-suggest").innerHTML = list
    .map((t) => `<button type="button" class="wl-suggestion" data-add="${t.ticker}"><b>${t.ticker}</b> ${escapeHtml(t.name)}${watchlist.includes(t.ticker) ? " · added" : ""}</button>`)
    .join("");
}

function add(ticker) {
  const valid = checkTicker(ticker);
  if (!valid) return;
  if (watchlist.includes(valid)) {
    message(`${valid} is already on your watchlist.`);
  } else {
    setList([...watchlist, valid], "add");
    message(`Added ${valid} (${BY_TICKER.get(valid).name}).`);
  }
  el("wl-input").value = "";
  renderSuggestions();
}

function submit(event) {
  event.preventDefault();
  const text = el("wl-input").value.trim();
  if (!text) return message("Type a ticker or company name.");
  if (text.length > INPUT_MAX || !INPUT_PATTERN.test(text)) return message(`Use up to ${INPUT_MAX} letters, numbers, or spaces.`);
  const exact = checkTicker(text);
  if (exact) return add(exact);
  const found = matches(text);
  if (found.length === 1) return add(found[0].ticker);
  if (found.length > 1) return message("More than one match: pick one from the list.");
  message(`"${text}" isn't in the AI universe. Pick one of the ${AI_UNIVERSE.length} stocks below.`);
}

// --- "Who traded it?" (live, under the shared lookup cap) --------------------------

async function whoTraded(ticker) {
  const out = el("wl-lookup");
  let data = lookupCache.get(ticker);
  if (!data) {
    out.innerHTML = `<p class="meta">Asking Bargo about ${ticker}…</p>`;
    data = await bargoLookup({ ticker });
    if (data.error) {
      out.innerHTML = `<p class="meta">${escapeHtml(data.error)}</p>`;
      return;
    }
    lookupCache.set(ticker, data);
    window.posthog?.capture("watchlist_lookup", { ticker });
  }
  const trades = data.trades.filter((t) => t.ticker === ticker);
  if (!trades.length) {
    out.innerHTML = `<p class="meta">No disclosed ${ticker} trades by members of Congress in Bargo's last ~3 months.</p>`;
    return;
  }
  // Who appears most often among the latest disclosures (counts only, no performance).
  const byMember = new Map();
  for (const t of trades) {
    const row = byMember.get(t.member_slug) || { trade: t, buys: 0, sells: 0, other: 0 };
    if (t.type === "purchase") row.buys += 1;
    else if (t.type === "sale") row.sells += 1;
    else row.other += 1;
    byMember.set(t.member_slug, row);
  }
  const items = [...byMember.values()]
    .sort((a, b) => b.buys + b.sells + b.other - (a.buys + a.sells + a.other) || String(a.trade.member).localeCompare(String(b.trade.member)))
    .map(({ trade, buys, sells, other }) => {
      const party = memberParty(trade);
      const parts = [buys && plural(buys, "purchase"), sells && plural(sells, "sale"), other && plural(other, "exchange")].filter(Boolean).join(", ");
      return `<li><b>${escapeHtml(trade.member)}</b> <span class="meta">${CHAMBER[trade.chamber] || ""} · ${escapeHtml(trade.state || "")} · ${party === "Unknown" ? "Party unknown" : party}</span>: ${parts}</li>`;
    }).join("");
  out.innerHTML = `<h3 class="wl-who-title">Who traded ${ticker} recently</h3>
    <ul class="wl-who-list">${items}</ul>
    <p class="meta">From the ${plural(trades.length, "most recent disclosed trade")} Bargo returned (free limit: 10 per lookup), last ~3 months. Live from <a href="https://www.bargo.ai/free-apis/congress" target="_blank" rel="noopener">Bargo</a> · Not investment advice. Counts only; no performance rankings.</p>`;
}

// --- View switching (#watchlist) -----------------------------------------------------

function showView() {
  const onWatchlist = window.location.hash === "#watchlist";
  el("view-dashboard").hidden = onWatchlist;
  el("view-watchlist").hidden = !onWatchlist;
  for (const link of document.querySelectorAll(".nav a")) {
    const active = (link.getAttribute("href") === "#watchlist") === onWatchlist;
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (onWatchlist) {
    window.posthog?.capture("watchlist_opened", { count: watchlist.length });
    openCommunity();
  } else {
    window.dispatchEvent(new Event("resize")); // the dashboard chart redraws at its real width
  }
}

export async function initWatchlist() {
  // A shared link (?watch=NVDA,AMD) sets the list, after the same validation.
  const shared = new URL(window.location.href).searchParams.get("watch");
  watchlist = shared !== null ? clean(shared.slice(0, 200).split(",")) : loadList();
  if (shared !== null) saveList();

  el("wl-form").addEventListener("submit", submit);
  el("wl-input").addEventListener("input", renderSuggestions);
  el("view-watchlist").addEventListener("click", (event) => {
    const target = event.target.closest("button");
    if (!target) return;
    if (target.dataset.add) add(target.dataset.add);
    else if (target.dataset.remove) setList(watchlist.filter((t) => t !== target.dataset.remove), "remove");
    else if (target.dataset.toggle) {
      const t = target.dataset.toggle;
      setList(watchlist.includes(t) ? watchlist.filter((x) => x !== t) : [...watchlist, t], watchlist.includes(t) ? "remove" : "add");
    } else if (target.dataset.preset === "core") setList([...CORE_TICKERS], "core");
    else if (target.dataset.preset === "clear") setList([], "clear");
    else if (target.dataset.who) whoTraded(target.dataset.who);
  });
  window.addEventListener("hashchange", showView);
  render();
  showView();

  try {
    const response = await fetch("../data/congress-ai-summary.json", { cache: "no-store" });
    const summary = await response.json();
    tickerStats = new Map((summary.by_ticker || []).map((t) => [t.ticker, t]));
  } catch { /* table shows "No disclosed trades"; the picker still works */ }
  summaryLoaded = true;
  renderTable();
}
