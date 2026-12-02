// Fails if the Edge Function's ticker list differs from the app's AI universe.
// Run: node scripts/check-universe.mjs
import { AI_TICKERS as app } from "../docs/app/congress-common.js";
import { AI_TICKERS as server } from "../supabase/functions/community/universe.js";

const same = app.length === server.length && app.every((t, i) => t === server[i]);
if (!same) {
  console.error("MISMATCH: update supabase/functions/community/universe.js to match docs/app/congress-common.js, then redeploy the function.");
  console.error("app:   ", app.join(","));
  console.error("server:", server.join(","));
  process.exit(1);
}
console.log(`OK: the Edge Function and the app share the same ${app.length}-ticker AI universe.`);
