// Community features (watch counts and the daily "Burst or Not?" crowd vote), backed by Supabase.
//
// KILL SWITCH: set `enabled: false` to hide every community feature and stop all
// requests to Supabase; the rest of the app keeps working. Rollback steps: AGENTS.md.
//
// Both values below are PUBLIC by design: the key can only call the read-only
// aggregate functions, and Row Level Security blocks every table. The server
// (service role / secret) key lives only inside Supabase.
export const COMMUNITY = {
  enabled: true,
  url: "https://umpyilbrrebfwohrprxh.supabase.co", // Project URL
  publicKey: "sb_publishable_zAYoGComv0_OKKPTrRvh4w_Ql2jzwNq", // publishable key (public)
};

// "Why is it [score]?": the AI-written daily brief under the Burst Index, from
// the "explain" Edge Function on the same Supabase project (URL and public key above).
//
// KILL SWITCH: set `enabled: false` to hide the brief and stop all requests to
// the function; the rest of the app (and the community features) keep working.
// Rollback steps: AGENTS.md. The OpenRouter key is a Supabase function secret,
// never in this file.
export const EXPLAIN = {
  enabled: true,
};
