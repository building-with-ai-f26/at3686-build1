-- Community features: watch counts and the daily "Burst or Not?" crowd vote.
--
-- Security model (see SECURITY.md):
--   * Row Level Security is ON for every table, with NO policies for anon or
--     authenticated, so the public key can't read or write any table directly.
--   * The browser reads only through three aggregate functions (granted to anon).
--   * Writes happen only in the "community" Edge Function, which calls the
--     write functions below with the service role (never granted to anon).
--   * No personal data: visitor_id is a random UUID made in the browser; IPs are
--     only used as salted hashes inside rate-limit buckets, deleted after a day.

-- ---------------------------------------------------------------- tables ----

create table public.watches (
  visitor_id uuid not null,
  ticker text not null check (ticker ~ '^[A-Z]{1,5}$'),
  last_seen timestamptz not null default now(),
  primary key (visitor_id, ticker)
);

create table public.votes (
  vote_day date not null,          -- New York date
  visitor_id uuid,                 -- cleared after 7 days; totals stay
  choice text not null check (choice in ('burst', 'not')),
  created_at timestamptz not null default now()
);
-- One vote per visitor per day.
create unique index votes_one_per_visitor_per_day on public.votes (vote_day, visitor_id) where visitor_id is not null;
create index votes_by_day on public.votes (vote_day);

create table public.rate_limits (
  bucket text not null,            -- e.g. "ip:<salted hash>" or "v:<visitor>:watch"
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (bucket, window_start)
);

alter table public.watches enable row level security;
alter table public.votes enable row level security;
alter table public.rate_limits enable row level security;
-- No policies on purpose. Belt and braces: remove the default table grants too.
revoke all on table public.watches, public.votes, public.rate_limits from anon, authenticated;

-- ------------------------------------------------- write functions (server) ----
-- Called only by the Edge Function with the service role.

-- Fixed-window counter. Returns true while the bucket is within its limit.
create function public.hit_rate_limit(p_bucket text, p_window_seconds integer, p_limit integer)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  n integer;
begin
  insert into rate_limits (bucket, window_start, hits) values (p_bucket, w, 1)
  on conflict (bucket, window_start) do update set hits = rate_limits.hits + 1
  returning hits into n;
  return n <= p_limit;
end $$;

-- Replace one visitor's watchlist (tickers already validated by the function).
create function public.sync_watchlist(p_visitor uuid, p_tickers text[])
returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from watches where visitor_id = p_visitor and not (ticker = any (p_tickers));
  insert into watches (visitor_id, ticker, last_seen)
  select p_visitor, t, now() from unnest(p_tickers) as t
  on conflict (visitor_id, ticker) do update set last_seen = now();
end $$;

-- Cast today's vote (one per visitor per day). Returns today's results for the voter.
create function public.cast_vote(p_visitor uuid, p_choice text)
returns table (already_voted boolean, total integer, burst_pct integer)
language plpgsql security definer set search_path = public as $$
declare
  d date := (now() at time zone 'America/New_York')::date;
  inserted integer;
begin
  insert into votes (vote_day, visitor_id, choice) values (d, p_visitor, p_choice)
  on conflict (vote_day, visitor_id) where visitor_id is not null do nothing;
  get diagnostics inserted = row_count;
  return query
    select inserted = 0,
           count(*)::integer,
           case when count(*) = 0 then null else round(100.0 * count(*) filter (where v.choice = 'burst') / count(*))::integer end
    from votes v where v.vote_day = d;
end $$;

-- ------------------------------------------------- read functions (public) ----
-- Aggregates only, with small numbers withheld on the server.

-- Watchers per ticker (last 30 days), only for tickers with 3+ watchers.
create function public.watch_counts()
returns table (ticker text, watchers integer)
language sql stable security definer set search_path = public as $$
  select w.ticker, count(*)::integer
  from watches w
  where w.last_seen > now() - interval '30 days'
  group by w.ticker
  having count(*) >= 3
  order by w.ticker;
$$;

-- "Most watched this week": watchers seen in the last 7 days, 3+ only.
create function public.most_watched_week(p_limit integer default 5)
returns table (ticker text, watchers integer)
language sql stable security definer set search_path = public as $$
  select w.ticker, count(*)::integer as watchers
  from watches w
  where w.last_seen > now() - interval '7 days'
  group by w.ticker
  having count(*) >= 3
  order by watchers desc, w.ticker
  limit least(greatest(coalesce(p_limit, 5), 1), 10);
$$;

-- Today's crowd vote: the total always; the Burst share only once there are 5+ votes.
create function public.crowd_today()
returns table (vote_day date, total integer, burst_pct integer)
language sql stable security definer set search_path = public as $$
  select d, count(v.*)::integer,
         case when count(v.*) >= 5 then round(100.0 * count(*) filter (where v.choice = 'burst') / count(v.*))::integer end
  from (select (now() at time zone 'America/New_York')::date as d) as today
  left join votes v on v.vote_day = today.d
  group by d;
$$;

-- Functions are executable by PUBLIC by default: lock them all down, then grant.
revoke execute on function public.hit_rate_limit(text, integer, integer) from public, anon, authenticated;
revoke execute on function public.sync_watchlist(uuid, text[]) from public, anon, authenticated;
revoke execute on function public.cast_vote(uuid, text) from public, anon, authenticated;
revoke execute on function public.watch_counts() from public;
revoke execute on function public.most_watched_week(integer) from public;
revoke execute on function public.crowd_today() from public;
grant execute on function public.hit_rate_limit(text, integer, integer) to service_role;
grant execute on function public.sync_watchlist(uuid, text[]) to service_role;
grant execute on function public.cast_vote(uuid, text) to service_role;
grant execute on function public.watch_counts() to anon, authenticated, service_role;
grant execute on function public.most_watched_week(integer) to anon, authenticated, service_role;
grant execute on function public.crowd_today() to anon, authenticated, service_role;

-- ------------------------------------------------------------- retention ----
-- Daily cleanup (pg_cron): rate-limit rows after 1 day, visitor IDs on votes
-- after 7 days (daily totals stay), and watchlists not seen for 90 days.
create function public.community_cleanup()
returns void
language sql security definer set search_path = public as $$
  delete from rate_limits where window_start < now() - interval '1 day';
  update votes set visitor_id = null
    where visitor_id is not null and vote_day < (now() at time zone 'America/New_York')::date - 7;
  delete from watches where last_seen < now() - interval '90 days';
$$;
revoke execute on function public.community_cleanup() from public, anon, authenticated;

create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('community-cleanup', '17 4 * * *', 'select public.community_cleanup()');
