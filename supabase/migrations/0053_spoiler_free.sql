-- Spoiler-free mode ("Watching it later?").
--
-- Two columns on user_prefs: spoiler_since, the first card date whose results
-- this account hides (null: off, the default), and spoiler_seen, the cards it
-- has watched since ("ufc|2027-01-16"). The row is owner-only (0004's policies
-- cover every column), so nobody else can see that you're a card behind, and
-- it goes with the account (0014 deletes the whole row).
--
-- The app does the hiding on the phone. The server's one part is
-- spoiler_held(): the accounts with a card under way or over that they haven't
-- watched, for send-push to hold result alerts and trash talk for. Nothing
-- here is read by picks, pick locks, reminders or scoring.
--
-- Additive and safe in any deploy order: before this runs, the app's write
-- fails quietly (this phone's copy stands) and send-push holds nobody.

alter table public.user_prefs
  add column if not exists spoiler_since date;
alter table public.user_prefs
  add column if not exists spoiler_seen text[] not null default '{}';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'user_prefs_spoiler_shape') then
    alter table public.user_prefs add constraint user_prefs_spoiler_shape
      check (cardinality(spoiler_seen) <= 40 and array_position(spoiler_seen, null) is null
             and (cardinality(spoiler_seen) = 0
                  or array_to_string(spoiler_seen, ',') ~ '^[a-z0-9-]{2,24}\|\d{4}-\d{2}-\d{2}(,[a-z0-9-]{2,24}\|\d{4}-\d{2}-\d{2})*$'));
  end if;
end $$;

-- The whole choice at once: p_since null turns it off. Turned on already, the
-- earlier start date stands and the watched lists are joined, so a second
-- phone that hadn't heard of a watched card can't hide it again. Entries more
-- than 60 days old are dropped, the newest 40 kept.
create or replace function public.set_spoiler_free(p_since date, p_seen text[])
returns json language plpgsql security invoker set search_path = public as $$
declare me text := auth.uid()::text; fresh text[]; today date := (now() at time zone 'America/New_York')::date; r record;
begin
  if me is null then raise exception 'not signed in'; end if;
  if cardinality(coalesce(p_seen, '{}')) > 60 then raise exception 'too many cards'; end if;
  select coalesce(array_agg(x order by right(x, 10) desc), '{}') into fresh from (
    select distinct s as x from unnest(coalesce(p_seen, '{}')) s
     where s ~ '^[a-z0-9-]{2,24}\|\d{4}-\d{2}-\d{2}$' and right(s, 10) >= to_char(today - 60, 'YYYY-MM-DD')) q;
  insert into public.user_prefs (user_id, spoiler_since, spoiler_seen, updated_at)
    values (me, case when p_since is null then null else greatest(least(p_since, today), today - 30) end,
            case when p_since is null then '{}'::text[] else fresh[1:40] end, now())
  on conflict (user_id) do update set
    spoiler_since = case when p_since is null then null
      else least(coalesce(public.user_prefs.spoiler_since, excluded.spoiler_since), excluded.spoiler_since) end,
    spoiler_seen = case when p_since is null then '{}'::text[]
      when public.user_prefs.spoiler_since is null then excluded.spoiler_seen
      else (select coalesce(array_agg(x order by right(x, 10) desc), '{}') from (
              select distinct x from unnest(public.user_prefs.spoiler_seen || excluded.spoiler_seen) x
               order by x limit 100) q where right(x, 10) >= to_char(today - 60, 'YYYY-MM-DD')) end,
    updated_at = now()
  returning spoiler_since, spoiler_seen into r;
  return json_build_object('since', r.spoiler_since, 'seen', r.spoiler_seen);
end $$;
revoke all on function public.set_spoiler_free(date, text[]) from public, anon;
grant execute on function public.set_spoiler_free(date, text[]) to authenticated;

-- Who has a card to catch up on: it has started, it is on or after their start
-- date, they haven't marked it watched, and it is two weeks old at most, or six
-- days for another promotion (spoiler.js's keepDays: the app lets go of it then
-- too, while the card is still listed to be marked watched). For the service key only.
create or replace function public.spoiler_held()
returns setof text language sql stable security invoker set search_path = public as $$
  with started as (
    select 'ufc' as promo, event_date from card_bells where first_bell <= now()
    union all
    select promotion, event_date from sport_card_bells where first_bell <= now())
  select p.user_id from user_prefs p
   where p.spoiler_since is not null and exists (
     select 1 from started s
      where s.event_date >= to_char(p.spoiler_since, 'YYYY-MM-DD')
        and s.event_date >= to_char((now() at time zone 'America/New_York')::date - case when s.promo = 'ufc' then 14 else 6 end, 'YYYY-MM-DD')
        and not (s.promo || '|' || s.event_date) = any(p.spoiler_seen))
$$;
revoke all on function public.spoiler_held() from public, anon, authenticated;
grant execute on function public.spoiler_held() to service_role;

-- Rollback:
-- drop function if exists public.spoiler_held();
-- drop function if exists public.set_spoiler_free(date, text[]);
-- alter table public.user_prefs drop constraint if exists user_prefs_spoiler_shape;
-- alter table public.user_prefs drop column if exists spoiler_since, drop column if exists spoiler_seen;
