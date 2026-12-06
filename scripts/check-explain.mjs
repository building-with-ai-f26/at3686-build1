// Fails if the AI brief's copy of the signals or bands (supabase/functions/explain/prompt.js)
// differs from the app's (docs/app/signals.js). Run: node scripts/check-explain.mjs
import { SIGNALS as appSignals, BOUNDS, BANDS as appBands } from "../docs/app/signals.js";
import { SIGNALS, BANDS } from "../supabase/functions/explain/prompt.js";

const problems = [];
if (appSignals.length !== SIGNALS.length) problems.push(`signal count: app ${appSignals.length}, brief ${SIGNALS.length}`);
appSignals.forEach((a, i) => {
  const b = SIGNALS[i] || {};
  if (a.id !== b.id || a.name !== b.name) problems.push(`signal ${i}: app ${a.id} "${a.name}", brief ${b.id} "${b.name}"`);
  const bounds = BOUNDS[a.id];
  if (!bounds || bounds.calm !== b.calm || bounds.frothy !== b.frothy) problems.push(`bounds for ${a.id} differ`);
});
if (appBands.map((b) => `${b.name}:${b.max}`).join() !== BANDS.map((b) => `${b.name}:${b.max}`).join()) problems.push("bands differ");
if (problems.length) {
  console.error("MISMATCH: update supabase/functions/explain/prompt.js to match docs/app/signals.js, bump PROMPT_VERSION, and redeploy.");
  problems.forEach((p) => console.error(" -", p));
  process.exit(1);
}
console.log(`OK: the AI brief and the app share the same ${SIGNALS.length} signals, bounds, and ${BANDS.length} bands.`);
