// Shared settings for the "Capitol Hill AI trades" panel, used by both the
// daily script (scripts/update-congress-summary.mjs) and the app (congress.js).

// The curated "AI universe": every ticker the app tracks (US-listed; TSM, ASML,
// and ARM are ADRs). The daily script, the watchlist picker, and every ticker
// input are checked against this list. To add a ticker, add a row here; the
// next daily run picks it up (check Bargo's quota: about 1–2 requests per ticker).
// Bargo lists Alphabet as GOOG; GOOGL is kept in case it appears.
export const AI_UNIVERSE = [
  // core: the original 9 behind the default Capitol Hill view
  { ticker: "NVDA", name: "NVIDIA", group: "core" },
  { ticker: "MSFT", name: "Microsoft", group: "core" },
  { ticker: "GOOGL", name: "Alphabet (Class A)", group: "core" },
  { ticker: "GOOG", name: "Alphabet (Class C)", group: "core" },
  { ticker: "META", name: "Meta Platforms", group: "core" },
  { ticker: "AMD", name: "Advanced Micro Devices", group: "core" },
  { ticker: "AVGO", name: "Broadcom", group: "core" },
  { ticker: "TSM", name: "Taiwan Semiconductor (ADR)", group: "core" },
  { ticker: "PLTR", name: "Palantir", group: "core" },
  // chips and hardware
  { ticker: "ARM", name: "Arm Holdings (ADR)", group: "chips" },
  { ticker: "QCOM", name: "Qualcomm", group: "chips" },
  { ticker: "MU", name: "Micron", group: "chips" },
  { ticker: "ASML", name: "ASML (ADR)", group: "chips" },
  { ticker: "INTC", name: "Intel", group: "chips" },
  { ticker: "MRVL", name: "Marvell", group: "chips" },
  { ticker: "SMCI", name: "Super Micro Computer", group: "chips" },
  { ticker: "DELL", name: "Dell Technologies", group: "chips" },
  { ticker: "ANET", name: "Arista Networks", group: "chips" },
  // cloud, software, and platforms
  { ticker: "AMZN", name: "Amazon", group: "software" },
  { ticker: "ORCL", name: "Oracle", group: "software" },
  { ticker: "CRM", name: "Salesforce", group: "software" },
  { ticker: "IBM", name: "IBM", group: "software" },
  { ticker: "ADBE", name: "Adobe", group: "software" },
  { ticker: "SNOW", name: "Snowflake", group: "software" },
  { ticker: "NOW", name: "ServiceNow", group: "software" },
  { ticker: "AAPL", name: "Apple", group: "software" },
  { ticker: "TSLA", name: "Tesla", group: "software" },
];
export const UNIVERSE_GROUPS = { core: "Core 9", chips: "Chips and hardware", software: "Cloud, software, and platforms" };
export const AI_TICKERS = AI_UNIVERSE.map((t) => t.ticker); // every tracked ticker
export const CORE_TICKERS = AI_UNIVERSE.filter((t) => t.group === "core").map((t) => t.ticker);
const UNIVERSE_SET = new Set(AI_TICKERS);

// The one validation rule for ticker input anywhere (picker, links, stored lists):
// returns the upper-case ticker if it's in the AI universe, otherwise null.
export function checkTicker(raw) {
  const ticker = String(raw ?? "").trim().toUpperCase();
  return /^[A-Z]{1,5}$/.test(ticker) && UNIVERSE_SET.has(ticker) ? ticker : null;
}

export const BARGO_API = "https://www.bargo.ai/free-apis/congress/v1";

// Trade-size filter. Members disclose a range (e.g. $15,001–$50,000), so a trade
// counts as "$15K+" when the LOW end of its range is at least $15,001.
export const AMOUNT_FILTERS = [
  { min: 15001, label: "$15K+" },
  { min: 50001, label: "$50K+" },
  { min: 250001, label: "$250K+" },
];

// Party matching. Bargo's data has no party field, so each trade is matched to
// the public-domain congress-legislators dataset
// (https://github.com/unitedstates/congress-legislators, CC0):
//   - House: by state + district (Bargo's "state" looks like "FL27")
//   - Senate: by state + last name

const SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv", "v"]);

export function normalizeName(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s-]/g, " ")
    .split(/[\s-]+/)
    .filter((part) => part && !SUFFIXES.has(part));
}

// "FL27" → "FL27", "CA1" → "CA01", "AKAL" / "AK" / "AK00" → "AK00".
export function houseSeat(state) {
  const match = /^([A-Z]{2})(\d{1,2}|AL)?$/i.exec(String(state || "").trim());
  if (!match) return null;
  const district = !match[2] || match[2].toUpperCase() === "AL" ? 0 : Number(match[2]);
  return `${match[1].toUpperCase()}${String(district).padStart(2, "0")}`;
}

// Builds the compact lookup from legislators-current.json:
// { house: { "FL27": "Republican" }, senate: { "WA": { "cantwell": "Democrat" } } }
export function buildPartyLookup(legislators) {
  const lookup = { house: {}, senate: {} };
  for (const person of legislators) {
    const term = person.terms[person.terms.length - 1];
    if (term.type === "rep") {
      lookup.house[`${term.state}${String(term.district ?? 0).padStart(2, "0")}`] = term.party;
    } else if (term.type === "sen") {
      const parts = normalizeName(person.name.last);
      const byState = (lookup.senate[term.state] ||= {});
      byState[parts.join(" ")] = term.party; // full last name, e.g. "van hollen"
      byState[parts[parts.length - 1]] = term.party; // last word, e.g. "hollen"
    }
  }
  return lookup;
}

// Returns "Democrat", "Republican", "Independent", or null when no match.
export function partyFor(trade, lookup) {
  if (trade.chamber === "house") {
    const seat = houseSeat(trade.state);
    return (seat && lookup.house[seat]) || null;
  }
  if (trade.chamber === "senate") {
    const state = String(trade.state || "").slice(0, 2).toUpperCase();
    const parts = normalizeName(trade.member);
    return lookup.senate[state]?.[parts[parts.length - 1]] || null;
  }
  return null;
}

// Groups any party value into the four buckets the panel shows.
export function partyBucket(party) {
  return ["Democrat", "Republican", "Independent"].includes(party) ? party : "Unknown";
}
