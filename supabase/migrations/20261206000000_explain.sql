-- "Why is it [score]?": the AI-written daily brief.
--
-- Security model (see SECURITY.md):
--   * Row Level Security is ON with NO policies, and table grants are revoked
--     from anon/authenticated: the public key can't read or write this table.
--   * Only the "explain" Edge Function (service role) reads and writes it, via
--     the two functions below. The browser gets a brief only from that function.
--   * Inputs are numbers only (validated in the function); no personal data.
--   * Rate limits reuse public.hit_rate_limit (from the community migration).

create table public.ai_briefs (
  brief_day date not null,              -- New York date
  input_hash text not null check (input_hash ~ '^[0-9a-f]{64}$'), -- SHA-256 of prompt version + model + facts
  facts text not null,                  -- the numbers the model saw (built by the function, no free text)
  brief text,                           -- null when the output check rejected it
  rejected_reasons text[],              -- why the output check rejected it (cached so it isn't retried all day)
  model text not null,
  prompt_version text not null,
  tokens_in integer,
  tokens_out integer,
  cost_usd numeric(10, 6),
  created_at timestamptz not null default now(),
  primary key (brief_day, input_hash)
);

alter table public.ai_briefs enable row level security;
revoke all on table public.ai_briefs from anon, authenticated;

-- Today's cached brief for one input set (null row if none yet).
create function public.get_brief(p_hash text)
returns table (brief text, rejected_reasons text[], model text)
language sql stable security definer set search_path = public as $$
  select b.brief, b.rejected_reasons, b.model
  from ai_briefs b
  where b.brief_day = (now() at time zone 'America/New_York')::date and b.input_hash = p_hash;
$$;

-- Save today's brief (or its rejection). If two requests raced, the first one wins.
create function public.save_brief(
  p_hash text, p_facts text, p_brief text, p_rejected text[], p_model text,
  p_prompt_version text, p_tokens_in integer, p_tokens_out integer, p_cost numeric)
returns void
language sql security definer set search_path = public as $$
  insert into ai_briefs (brief_day, input_hash, facts, brief, rejected_reasons, model, prompt_version, tokens_in, tokens_out, cost_usd)
  values ((now() at time zone 'America/New_York')::date, p_hash, p_facts, p_brief, p_rejected, p_model, p_prompt_version, p_tokens_in, p_tokens_out, p_cost)
  on conflict (brief_day, input_hash) do nothing;
$$;

revoke execute on function public.get_brief(text) from public, anon, authenticated;
revoke execute on function public.save_brief(text, text, text, text[], text, text, integer, integer, numeric) from public, anon, authenticated;
grant execute on function public.get_brief(text) to service_role;
grant execute on function public.save_brief(text, text, text, text[], text, text, integer, integer, numeric) to service_role;

-- Retention: keep 30 days of briefs (rate-limit rows are already cleaned daily by community_cleanup).
create function public.explain_cleanup()
returns void
language sql security definer set search_path = public as $$
  delete from ai_briefs where brief_day < (now() at time zone 'America/New_York')::date - 30;
$$;
revoke execute on function public.explain_cleanup() from public, anon, authenticated;

select cron.schedule('explain-cleanup', '27 4 * * *', 'select public.explain_cleanup()');
