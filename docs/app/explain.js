// "Why is it [score]?": the AI-written daily brief under the Burst Index.
//
// - KILL SWITCH: if EXPLAIN.enabled is false (docs/app/config.js), nothing here
//   renders and no request is sent.
// - FAIL CLOSED: on any error (network, 429, rejected or failed brief) the box
//   stays hidden and the rest of the app keeps working.
// - Sends numbers only (scores, raw figures, change, driver id) to the "explain"
//   Edge Function, which validates them, returns today's cached brief or writes a
//   new one, and checks it (grounded, names the driver, short, no advice).
// - The brief is shown with textContent, never as HTML.
import { COMMUNITY, EXPLAIN } from "./config.js";

export const explainEnabled = Boolean(EXPLAIN.enabled && COMMUNITY.url && COMMUNITY.publicKey);

const TIMEOUT_MS = 25000; // a new brief takes a few seconds; cached ones are instant
let lastBody = null;      // the request for the brief now on screen (skip identical re-requests)
let requestId = 0;        // only the newest request may update the box

function hide() {
  const box = document.getElementById("ai-brief");
  if (box) box.hidden = true;
}

// `input`: { index, change_30d, method_change, driver, signals } (see supabase/functions/explain/prompt.js).
export async function showBrief(input) {
  const box = document.getElementById("ai-brief");
  if (!explainEnabled || !box) return;
  if (!input) { lastBody = null; hide(); return; }
  const body = JSON.stringify(input);
  if (body === lastBody && !box.hidden) return; // same numbers: the brief on screen is still right
  const id = ++requestId;
  try {
    const response = await fetch(`${COMMUNITY.url}/functions/v1/explain`, {
      method: "POST",
      headers: { apikey: COMMUNITY.publicKey, "Content-Type": "application/json" },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (id !== requestId) return; // a newer request (e.g. Refresh) replaced this one
    if (response.status === 429) window.posthog?.capture("rate_limit_hit", { endpoint: "explain" });
    const data = response.ok ? await response.json() : null;
    if (!data?.ok || typeof data.brief !== "string" || !data.brief.trim()) { lastBody = null; hide(); return; }
    box.querySelector(".ai-brief-q").textContent = `Why is it ${Math.round(input.index)}?`;
    box.querySelector(".ai-brief-text").textContent = data.brief;
    box.hidden = false;
    lastBody = body;
    window.posthog?.capture("ai_brief_viewed", { cached: Boolean(data.cached), band: data.band });
  } catch {
    if (id === requestId) { lastBody = null; hide(); }
  }
}
