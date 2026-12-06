// Burst or Not app: range tabs, refresh, chart, signal cards, and data table.
// Loaded by docs/app/index.html as a module (moved out of the page so the
// Content-Security-Policy can forbid inline scripts).
import {
  SIGNALS, MANUAL_SIGNAL, BANDS, bandFor, indexScore, escapeHtml, signalLevel,
  fetchPolymarketMarkets, polymarketSubScore,
  fetchOpenRouterModels, openRouterTrendAt,
  manualAt, manualSubScore,
  VALUATION_SIGNAL, valuationAt, valuationPremium, valuationSubScore,
} from "./signals.js";
import { loadHistory, drawIndexChart, sparkline, todayIso, formatDate } from "./history.js";
import { initCongressPanel } from "./congress.js";
import { initWatchlist } from "./watchlist.js";
import { initCrowd, refreshCrowdModel } from "./community.js";
import { showBrief } from "./explain.js";

const RANGES = { "1W": 7, "1M": 30, "3M": 90, All: Infinity };
const RANGE_WORDS = { "1W": "past week", "1M": "past month", "3M": "past 3 months" };
const SHORT_NAMES = { polymarket: "Polymarket", openrouter: "OpenRouter", manual: "VC share", valuation: "Tech valuation" };
// Method changes drawn on the history chart, so a step isn't read as a market move.
const MARKERS = [{ date: VALUATION_SIGNAL.added, label: "Valuation signal added" }];
const STALE_DAYS = 14; // a weekly figure older than this gets an "may be out of date" note
let range = "1M";
let state = null; // { rows, live }

// Fetch today's signals and the daily history. Today's point uses the live
// values, so the chart always ends at the headline number.
async function loadAll() {
  const [marketsResult, modelsResult] = await Promise.allSettled([fetchPolymarketMarkets(), fetchOpenRouterModels()]);
  const markets = marketsResult.status === "fulfilled" ? marketsResult.value : [];
  const models = modelsResult.status === "fulfilled" ? modelsResult.value : null;
  const today = todayIso();
  const live = {
    markets,
    polymarket: polymarketSubScore(markets.map((m) => m.yes)),
    openrouter: models ? openRouterTrendAt(models, Date.now() / 1000) : null,
    manual: manualAt(today),
    valuation: valuationAt(today),
    errors: {
      polymarket: marketsResult.reason?.message || (markets.length ? null : "no markets loaded"),
      openrouter: modelsResult.reason?.message || "too few models to compare",
      valuation: "no weekly figure entered yet",
    },
  };

  let rows = [];
  try { rows = await loadHistory(markets, models); } catch { rows = []; }
  const sub = {
    polymarket: live.polymarket?.score ?? null,
    openrouter: live.openrouter?.score ?? null,
    manual: manualSubScore(live.manual),
    valuation: valuationSubScore(live.valuation),
  };
  const todayRow = { date: today, ...sub, index: indexScore(sub) };
  if (rows.at(-1)?.date === today) rows[rows.length - 1] = todayRow;
  else rows.push(todayRow);

  // Only compare like with like: a past day counts toward the chart only if it
  // has every signal today has that existed on that day (e.g. if price history
  // fails to load, the history is left blank instead of showing a fake jump).
  // A signal with a `since` date only applies from then on; the chart marks it.
  const todaySignals = SIGNALS.filter((s) => Number.isFinite(todayRow[s.id]));
  for (const row of rows) {
    if (todaySignals.some((s) => (!s.since || row.date >= s.since) && !Number.isFinite(row[s.id]))) row.index = null;
  }
  return { rows, live };
}

function rowsInRange() {
  const days = RANGES[range];
  return Number.isFinite(days) ? state.rows.slice(-(days + 1)) : state.rows;
}

const fmtIndex = (v) => (Number.isFinite(v) ? v.toFixed(1) : "–");
const fmtSub = (v) => (Number.isFinite(v) ? Math.round(v) : "–");
const arrow = (d) => (d > 0 ? "▲" : d < 0 ? "▼" : "■");

// Semicircle gauge: one arc per band (the current band brighter) and a needle at the score.
function renderGauge(score) {
  const svg = document.getElementById("gauge");
  const cx = 150, cy = 150, r = 120;
  const point = (v, radius = r) => {
    const angle = Math.PI * (1 - v / 100);
    return [cx + radius * Math.cos(angle), cy - radius * Math.sin(angle)];
  };
  const current = Number.isFinite(score) ? bandFor(score).name : null;
  let lower = 0;
  const arcs = BANDS.map((band) => {
    const [x1, y1] = point(lower + 1);
    const [x2, y2] = point(band.max - 1);
    lower = band.max;
    return `<path class="seg" d="M${x1.toFixed(1)} ${y1.toFixed(1)} A${r} ${r} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}" stroke="var(--band-${band.name.toLowerCase()})" opacity="${band.name === current ? 1 : 0.45}" />`;
  });
  let needle = "";
  if (Number.isFinite(score)) {
    const [nx, ny] = point(Math.max(0, Math.min(100, score)), r - 34);
    needle = `<line class="needle" x1="${cx}" y1="${cy}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" />`;
  }
  svg.innerHTML = `${arcs.join("")}${needle}<circle class="hub" cx="${cx}" cy="${cy}" r="6" /><text x="24" y="166">Fearful</text><text x="276" y="166" text-anchor="end">Frothy</text>`;
  svg.setAttribute("aria-label", Number.isFinite(score) ? `Burst Index gauge: ${score.toFixed(1)} of 100, ${current}` : "Burst Index gauge");
}

function renderHeadline(rows) {
  const first = rows[0];
  const last = rows.at(-1);
  document.getElementById("value").textContent = fmtIndex(last.index);
  renderGauge(last.index);
  if (Number.isFinite(last.index)) {
    const band = bandFor(last.index);
    document.getElementById("band-name").textContent = band.name;
    document.getElementById("band-dot").style.background = `var(--band-${band.name.toLowerCase()})`;
    // Plain-English headline: "52 / Hot: AI hype is running above fundamentals. ..."
    const strong = document.createElement("strong");
    strong.textContent = `${Math.round(last.index)} / ${band.name}:`;
    document.getElementById("headline").replaceChildren(strong, ` ${band.meaning} Higher = more bubble risk, not a crash date.`);
  } else {
    document.getElementById("headline").textContent = "The Burst Index couldn't be calculated right now. Try Refresh signals.";
  }
  const delta = document.getElementById("delta");
  if (rows.length > 1 && Number.isFinite(first.index) && Number.isFinite(last.index)) {
    const diff = last.index - first.index;
    const pct = (diff / first.index) * 100;
    const period = rows.length === RANGES[range] + 1 ? RANGE_WORDS[range] : `since ${formatDate(first.date)}`;
    const change = document.createElement("span"); // red for down, green for up
    change.className = diff < 0 ? "down" : diff > 0 ? "up" : "";
    change.textContent = `${arrow(diff)} ${Math.abs(diff).toFixed(1)} pts (${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}%)`;
    const crossing = MARKERS.find((m) => first.date < m.date && last.date >= m.date);
    delta.replaceChildren(change, ` · ${period}${crossing ? ` · includes the ${formatDate(crossing.date)} method change (a 4th signal was added)` : ""}`);
  } else {
    delta.textContent = "Not enough history for this range yet.";
  }
  const loaded = SIGNALS.filter((s) => Number.isFinite(last[s.id])).length;
  document.getElementById("updated").textContent =
    `${loaded} of ${SIGNALS.length} signals · Updated ${new Date().toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
}

// Which signal moved the index most over these rows (its share of the index change).
// Returns { s, from, to, effect } or undefined. Shared by the driver line and the AI brief.
function biggestDriver(rows) {
  const first = rows[0];
  const last = rows.at(-1);
  const counted = SIGNALS.filter((s) => Number.isFinite(last[s.id])).length;
  return SIGNALS
    .filter((s) => Number.isFinite(first[s.id]) && Number.isFinite(last[s.id]))
    .map((s) => ({ s, from: first[s.id], to: last[s.id], effect: (last[s.id] - first[s.id]) / counted }))
    .sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect))[0];
}

function renderDriver(rows) {
  const first = rows[0];
  const el = document.getElementById("driver");
  const top = biggestDriver(rows);
  if (rows.length < 2 || !Number.isFinite(first.index)) {
    el.textContent = "";
    return;
  }
  if (!top || Math.abs(top.effect) < 0.5) {
    el.textContent = "No single signal moved the index much over this range.";
    return;
  }
  el.innerHTML = `Biggest driver: <strong>${escapeHtml(top.s.name)}</strong>, ${arrow(top.effect)} ${Math.abs(top.effect).toFixed(1)} index pts (sub-score ${Math.round(top.from)} → ${Math.round(top.to)})`;
}

// The AI brief's input: numbers only, always over the last 30 days (whatever range
// tab is selected). Returns null if today's index couldn't be calculated.
function briefInput() {
  const { rows, live } = state;
  const today = rows.at(-1);
  if (!Number.isFinite(today?.index)) return null;
  const raw = {
    polymarket: live.polymarket?.avgYes,
    openrouter: live.openrouter?.ratio,
    manual: live.manual?.value,
    valuation: valuationPremium(live.valuation),
  };
  const signals = {};
  for (const s of SIGNALS) {
    signals[s.id] = Number.isFinite(today[s.id]) && Number.isFinite(raw[s.id]) ? { score: today[s.id], raw: raw[s.id] } : null;
  }
  const window30 = rows.slice(-(RANGES["1M"] + 1));
  const first = window30[0];
  const hasChange = window30.length > 1 && Number.isFinite(first.index);
  const top = hasChange ? biggestDriver(window30) : null;
  return {
    index: Math.round(today.index * 10) / 10,
    change_30d: hasChange ? Math.round((today.index - first.index) * 10) / 10 : null,
    method_change: hasChange && MARKERS.some((m) => first.date < m.date && today.date >= m.date),
    driver: top && Math.abs(top.effect) >= 0.5 ? top.s.id : null,
    signals,
  };
}

function describePoint(tooltip, row) {
  tooltip.replaceChildren();
  const add = (cls, parts) => {
    const div = document.createElement("div");
    div.className = cls;
    for (const [text, strong] of parts) {
      const node = strong ? document.createElement("strong") : document.createTextNode(text);
      if (strong) node.textContent = text;
      div.append(node);
    }
    tooltip.append(div);
  };
  add("tt-date", [[formatDate(row.date, true)]]);
  add("tt-main", [[fmtIndex(row.index), true], [` Burst Index · ${bandFor(row.index).name}`]]);
  for (const s of SIGNALS) {
    if (s.since && row.date < s.since) continue; // not part of the index yet on this day
    add("tt-row", [[String(fmtSub(row[s.id])), true], [` ${SHORT_NAMES[s.id]}`]]);
  }
  const marker = MARKERS.find((m) => m.date === row.date);
  if (marker) add("tt-row", [[`${marker.label} this day`]]);
}

function cardContent(id) {
  const { live } = state;
  if (id === "polymarket" && live.polymarket) {
    return {
      figure: `${(live.polymarket.avgYes * 100).toFixed(1)}%`,
      figureLabel: 'average "Yes" chance across 3 markets',
      body: `<ul>${live.markets.map((m) => `<li><a href="${m.url}" target="_blank" rel="noopener">${escapeHtml(m.question)}</a>: ${(m.yes * 100).toFixed(1)}%${m.endDate ? ` <span class="meta">(ends ${formatDate(m.endDate.slice(0, 10), true)})</span>` : ""}</li>`).join("")}</ul>
        <p class="meta">How it's scored: average odds of 5% or less → 0 (no bubble signs); 50% or more → 100 (strong bubble signs); in between scales evenly. ${live.markets.length} of 3 markets loaded.</p>`,
    };
  }
  if (id === "openrouter" && live.openrouter) {
    const t = live.openrouter;
    const change = (t.ratio - 1) * 100;
    return {
      figure: Math.abs(change) < 0.5 ? "±0%" : `${change < 0 ? "−" : "+"}${Math.abs(change).toFixed(0)}%`,
      figureLabel: Math.abs(change) < 0.5
        ? "new models' price vs. the year before: about the same"
        : `new models' price vs. the year before: ${change < 0 ? "cheaper" : "pricier"}`,
      body: `<p>Compares the median price of paid models released on OpenRouter in the last 6 months with those released in the year before; ":batch" discount copies of existing models are left out.</p>
        <ul>
          <li>Released in the last 6 months: median $${t.recentMedian.toFixed(2)} per million input tokens (${t.recentCount} paid models)</li>
          <li>Released 6–18 months ago: median $${t.priorMedian.toFixed(2)} (${t.priorCount} paid models)</li>
        </ul>
        <p class="meta">How it's scored: new models 20% pricier or more → 0 (no bubble signs); 40% cheaper or more → 100 (strong bubble signs); in between scales evenly.</p>
        <p class="note">Falling prices can also reflect efficiency gains, so this signal is directional, not definitive.</p>`,
    };
  }
  if (id === "manual" && live.manual) {
    const m = live.manual;
    return {
      figure: `${m.value}%`,
      figureLabel: `of global VC funding went to AI · ${escapeHtml(MANUAL_SIGNAL.source)}, ${escapeHtml(m.quarter)}`,
      body: `<ul>${MANUAL_SIGNAL.values.map((v) => `<li>${escapeHtml(v.quarter)}: ${v.approx ? "~" : ""}${v.value}%${v === m ? " (current)" : ""}</li>`).join("")}</ul>
        <p class="meta">How it's scored: 20% or less → 0 (no bubble signs); 80% or more → 100 (strong bubble signs); in between scales evenly. Source: ${escapeHtml(MANUAL_SIGNAL.source)}, ${escapeHtml(m.quarter)}, entered by hand each quarter.</p>`,
    };
  }
  if (id === "valuation" && live.valuation) {
    const v = live.valuation;
    const premium = valuationPremium(v);
    const rounded = Math.round(premium);
    const ageDays = Math.round((Date.parse(todayIso()) - Date.parse(v.asOf)) / 86400000);
    const stale = ageDays > STALE_DAYS ? ` · may be out of date (${ageDays} days old)` : "";
    const sentence = Math.abs(rounded) < 1
      ? "Tech stocks trade in line with the market"
      : `Tech stocks trade about ${Math.abs(rounded)}% ${rounded > 0 ? "above" : "below"} the market`;
    return {
      figure: Math.abs(rounded) < 1 ? "±0%" : `${rounded > 0 ? "+" : "−"}${Math.abs(rounded)}%`,
      figureLabel: `${sentence} (forward P/E ${v.techPE.toFixed(1)} vs. ${v.marketPE.toFixed(1)})`,
      source: `${escapeHtml(VALUATION_SIGNAL.source)} · as of ${formatDate(v.asOf, true)}${stale}`,
      body: `<p>Compares the forward 12-month P/E (price ÷ next year's expected earnings) of the S&P 500's information technology sector with the whole S&P 500.</p>
        <ul>${VALUATION_SIGNAL.values.slice(0, 6).map((e) => `<li><a href="${escapeHtml(e.url)}" target="_blank" rel="noopener">As of ${formatDate(e.asOf, true)}${e.report ? ` (${escapeHtml(e.report)} report)` : ""}</a>: tech ${e.techPE.toFixed(1)} vs. market ${e.marketPE.toFixed(1)} (${valuationPremium(e) >= 0 ? "+" : "−"}${Math.abs(valuationPremium(e)).toFixed(1)}%)${e === v ? " (current)" : ""}</li>`).join("")}</ul>
        <p class="meta">How it's scored: a premium of 0% or less → 0 (no bubble signs); +100% or more (twice the market's P/E) → 100 (strong bubble signs); in between scales evenly. Source: ${escapeHtml(VALUATION_SIGNAL.source)}, entered by hand each week. Part of the Burst Index since ${formatDate(VALUATION_SIGNAL.added, true)}.</p>
        <p class="note">The tech sector includes NVIDIA, Microsoft, Broadcom, AMD, and Palantir, but not Alphabet, Meta, or Amazon (other sectors), so this is "tech", not strictly "AI".</p>`,
    };
  }
  return null;
}

function renderCards(rows) {
  const today = state.rows.at(-1);
  for (const s of SIGNALS) {
    const card = document.getElementById(`signal-${s.id}`);
    const content = cardContent(s.id);
    const score = today[s.id];
    const name = `<span class="signal-name">${escapeHtml(s.name)}</span><span class="signal-measures">${escapeHtml(s.measures)}</span>`;
    // Card face: real figure, score out of 100 with a bar, and a plain-English level.
    const face = (figure, label, spark, source = "") => `${name}
      <span class="signal-row"><span><span class="signal-fig num">${figure}</span><span class="signal-fig-label">${label}</span>${source ? `<span class="signal-source">${source}</span>` : ""}</span>
        <span class="signal-score"><span><span class="num">${fmtSub(score)}</span><span class="signal-unit">/100</span></span>${spark}</span></span>
      <span class="score-bar"><i style="width:${Number.isFinite(score) ? Math.round(score) : 0}%"></i></span>
      <span class="signal-foot"><span class="signal-level">${signalLevel(score) || "Unavailable"}</span><span class="signal-more">Details</span></span>`;
    card.innerHTML = content
      ? `<summary>${face(content.figure, content.figureLabel, sparkline(rows, s.id), content.source)}</summary>
         <div class="signal-body">${content.body}</div>`
      : `<summary>${face("–", "Unavailable", "")}</summary>
         <div class="signal-body"><p class="meta">Could not load this signal (${escapeHtml(state.live.errors[s.id] || "unknown error")}). It is left out of the index.</p></div>`;
  }
}

function renderTable(rows) {
  const head = `<tr><th>Date</th><th>Burst Index</th>${SIGNALS.map((s) => `<th>${SHORT_NAMES[s.id]}</th>`).join("")}</tr>`;
  const body = [...rows].reverse()
    .map((r) => `<tr><td>${formatDate(r.date, true)}</td><td>${fmtIndex(r.index)}</td>${SIGNALS.map((s) => `<td>${fmtSub(r[s.id])}</td>`).join("")}</tr>`)
    .join("");
  document.getElementById("table").innerHTML = `<table><thead>${head}</thead><tbody>${body}</tbody></table>`;
}

function render() {
  const rows = rowsInRange();
  renderHeadline(rows);
  drawIndexChart(document.getElementById("chart"), rows, describePoint, MARKERS);
  renderDriver(rows);
  renderCards(rows);
  renderTable(rows);
  refreshCrowdModel(); // "Model: X (band)" next to the crowd vote follows the headline
}

async function main() {
  document.getElementById("signals").innerHTML = SIGNALS.map(
    (s) => `<details class="signal" id="signal-${s.id}"><summary><span class="signal-name">${escapeHtml(s.name)}</span><span class="signal-measures">Loading…</span></summary></details>`
  ).join("");

  // Analytics: record which signal cards people open.
  SIGNALS.forEach((s) => {
    document.getElementById(`signal-${s.id}`).addEventListener("toggle", (event) => {
      if (event.target.open) window.posthog?.capture("signal_card_opened", { signal: s.id });
    });
  });

  document.getElementById("ranges").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-range]");
    if (!button || !state) return;
    range = button.dataset.range;
    document.querySelectorAll("#ranges button").forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
    render();
    window.posthog?.capture("chart_range_changed", { range });
  });

  const refresh = document.getElementById("refresh");
  const overview = document.getElementById("overview");

  // Courtesy throttle (client-side only): 30 seconds between refreshes, so one
  // visitor can't hammer Polymarket's and OpenRouter's free public APIs. During
  // the cooldown the button is marked aria-disabled (not `disabled`), so a click
  // still reaches us and can be counted, but does nothing else.
  const COOLDOWN_SECONDS = 30;
  let cooldownEnds = 0;
  let cooldownTimer = null;
  const secondsLeft = () => Math.max(0, Math.ceil((cooldownEnds - Date.now()) / 1000));
  const tickCooldown = () => {
    const left = secondsLeft();
    if (left > 0) {
      refresh.textContent = `Refresh again in ${left}s`;
      return;
    }
    clearInterval(cooldownTimer);
    refresh.removeAttribute("aria-disabled");
    refresh.textContent = "Refresh signals";
  };
  const startCooldown = () => {
    cooldownEnds = Date.now() + COOLDOWN_SECONDS * 1000;
    refresh.setAttribute("aria-disabled", "true");
    tickCooldown();
    cooldownTimer = setInterval(tickCooldown, 1000);
  };

  refresh.addEventListener("click", async () => {
    if (secondsLeft() > 0) {
      window.posthog?.capture("refresh_cooldown_hit", { seconds_left: secondsLeft() });
      return;
    }
    refresh.disabled = true;
    refresh.textContent = "Refreshing…";
    overview.classList.add("refreshing");
    state = await loadAll();
    render();
    showBrief(briefInput()); // the AI brief follows the new numbers (unchanged numbers: no request)
    overview.classList.remove("refreshing");
    const today = state.rows.at(-1);
    window.posthog?.capture("signals_refreshed", {
      froth_score: Number(fmtIndex(today.index)),
      signals_loaded: SIGNALS.filter((s) => Number.isFinite(today[s.id])).length,
    });
    refresh.disabled = false;
    startCooldown();
  });

  let resizeFrame;
  window.addEventListener("resize", () => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => state && drawIndexChart(document.getElementById("chart"), rowsInRange(), describePoint, MARKERS));
  });

  state = await loadAll();
  render();
  refresh.disabled = false;
  showBrief(briefInput()); // AI-written "Why is it [score]?" (does nothing if its kill switch is off)
  initCrowd(); // community crowd vote (does nothing if the kill switch is off)
}

main();
initCongressPanel(); // independent of the Burst Index; loads in parallel
initWatchlist(); // the #watchlist view
