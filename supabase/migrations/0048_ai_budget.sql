-- One monthly dollar budget for this app's own AI calls.
--
-- ai_usage (0009) counts calls a day. This counts what they cost, across every
-- provider, for this app only: the AI accounts are shared with another app in
-- this project, which these tables and functions never touch. ai-breakdown,
-- room-recap and announcer-voice take from it before each paid call.
--
-- How it works: a call first books its dearest plausible cost (the hold), then
-- the real cost, from the token counts the provider returns, replaces it. A
-- call that dies in between leaves its hold booked, so the total can only err
-- high. One day may spend at most day_share of what the month has left, so one
-- bad day can't use up the month, and a new day always has something again.
--
-- month_usd null (as created) = spending is recorded, nothing is refused.
-- Setting it is one update; no deploy:
--   update public.ai_budget set month_usd = 20;
--
-- No personal data: a day, a function name, an amount. Service role only.
-- Apply any time: until it exists the functions fall back to an in-memory
-- allowance. Rollback at the bottom.

create table if not exists public.ai_budget (
  only_row  boolean primary key default true check (only_row),
  month_usd numeric check (month_usd is null or month_usd >= 0),
  day_share numeric not null default 0.25 check (day_share > 0 and day_share <= 1)
);
insert into public.ai_budget default values on conflict do nothing;

create table if not exists public.ai_spend (
  day    date   not null,
  fn     text   not null,
  micros bigint not null default 0,   -- millionths of a US dollar
  calls  int    not null default 0,
  primary key (day, fn)
);
alter table public.ai_budget enable row level security;
alter table public.ai_spend  enable row level security;
revoke all on public.ai_budget, public.ai_spend from public, anon, authenticated;
grant select on public.ai_budget, public.ai_spend to service_role;

-- What a call cost, in millionths of a dollar: list prices per million tokens.
-- (read 2026-12-24). A cache read is at most a tenth of the input price, a cache
-- write 1.25 times it, a web search one cent. A model not listed is priced as the dearest one, so a
-- model changed by a secret is never undercounted.
create or replace function public.ai_price_micros(p_model text, p_in bigint, p_out bigint, p_cache_read bigint, p_cache_write bigint, p_searches bigint)
returns bigint language sql immutable set search_path = public as $$
  select ceil((greatest(coalesce(p_in, 0), 0) + greatest(coalesce(p_cache_read, 0), 0) * 0.1 + greatest(coalesce(p_cache_write, 0), 0) * 1.25) * i
              + greatest(coalesce(p_out, 0), 0) * o + greatest(coalesce(p_searches, 0), 0) * 10000)::bigint
  from (select
    case when p_model like 'claude-haiku-5-5%' then 0.1  when p_model like 'claude-haiku-4-5%' then 1
         when p_model like 'claude-sonnet-5%'  then 2    when p_model like 'claude-sonnet-4%'  then 3
         when p_model like 'grok-4.20%'        then 1.25 else 10 end as i,
    case when p_model like 'claude-haiku-5-5%' then 0.5  when p_model like 'claude-haiku-4-5%' then 5
         when p_model like 'claude-sonnet-5%'  then 10   when p_model like 'claude-sonnet-4%'  then 15
         when p_model like 'grok-4.20%'        then 2.5  else 50 end as o) p
$$;

-- Book p_hold for one call. The UTC day it was booked to, or null when today's
-- share of the month's budget can't cover it. The lock makes the check and the
-- booking one step, so two calls can't both take the last of it.
create or replace function public.ai_spend_take(p_fn text, p_hold bigint)
returns date language plpgsql security definer set search_path = public as $$
declare
  today date := (now() at time zone 'utc')::date;
  cap numeric; share numeric; before_today numeric; so_far numeric;
begin
  if coalesce(p_fn, '') = '' or p_hold is null or p_hold < 0 then return null; end if;
  perform pg_advisory_xact_lock(hashtext('ufc_ai_spend'));
  select month_usd * 1000000, day_share into cap, share from ai_budget;
  if cap is not null then
    select coalesce(sum(micros) filter (where day < today), 0), coalesce(sum(micros) filter (where day = today), 0)
      into before_today, so_far from ai_spend where day >= date_trunc('month', today)::date and day <= today;
    if so_far + p_hold > (cap - before_today) * share then return null; end if;
  end if;
  insert into ai_spend (day, fn, micros, calls) values (today, p_fn, p_hold, 1)
  on conflict (day, fn) do update set micros = ai_spend.micros + excluded.micros, calls = ai_spend.calls + 1;
  return today;
end $$;

-- Replace the hold with what the call really cost. All zeros = nothing billed.
create or replace function public.ai_spend_settle(p_day date, p_fn text, p_hold bigint, p_model text,
  p_in bigint default 0, p_out bigint default 0, p_cache_read bigint default 0, p_cache_write bigint default 0, p_searches bigint default 0)
returns void language sql security definer set search_path = public as $$
  update ai_spend set micros = greatest(0, micros - greatest(coalesce(p_hold, 0), 0)
      + ai_price_micros(p_model, p_in, p_out, p_cache_read, p_cache_write, p_searches))
   where day = p_day and fn = p_fn;
$$;

revoke all on function public.ai_price_micros(text, bigint, bigint, bigint, bigint, bigint) from public, anon, authenticated;
revoke all on function public.ai_spend_take(text, bigint) from public, anon, authenticated;
revoke all on function public.ai_spend_settle(date, text, bigint, text, bigint, bigint, bigint, bigint, bigint) from public, anon, authenticated;
grant execute on function public.ai_price_micros(text, bigint, bigint, bigint, bigint, bigint) to service_role;
grant execute on function public.ai_spend_take(text, bigint) to service_role;
grant execute on function public.ai_spend_settle(date, text, bigint, text, bigint, bigint, bigint, bigint, bigint) to service_role;

-- Rollback:
-- drop function if exists public.ai_spend_settle(date, text, bigint, text, bigint, bigint, bigint, bigint, bigint);
-- drop function if exists public.ai_spend_take(text, bigint);
-- drop function if exists public.ai_price_micros(text, bigint, bigint, bigint, bigint, bigint);
-- drop table if exists public.ai_spend, public.ai_budget;
