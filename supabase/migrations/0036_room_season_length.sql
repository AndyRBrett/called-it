-- Leaderboard seasons (2027 on): a room's host picks how long its seasons run.
--
-- A season is a stretch of calendar months from 2027-01-01, and its standings
-- are the board's own rows for those dates, so every phone works out the same
-- season, the same standings and the same champion. Everything before 2027 is
-- one season per year (2026 is its own, finished). The app's board (Everyone)
-- runs 2-month seasons, the default here too.
--
-- season_cuts is the room's plan: a list of {from, months}, oldest first. A
-- new length starts with the season that is running (or the first one, before
-- 2027) when that season, at the new length, still takes in today; otherwise
-- it starts with the next season. Either way a finished season, and its
-- champion, never changes. season_months is the newest length picked.

-- Owner only, through set_room_season_months(): neither column is in rooms'
-- column UPDATE grant (0006 grants name only).
--
-- Apply after 0006 and 0035 (is_account). Safe to run again; a database that
-- ran the first, two-argument version drops it here. Rollback at the bottom.

alter table public.rooms add column if not exists season_months smallint not null default 2;
alter table public.rooms add column if not exists season_cuts jsonb not null default '[]'::jsonb;
do $$ begin
  alter table public.rooms add constraint rooms_season_months check (season_months in (1, 2, 3, 4, 6, 12));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.rooms add constraint rooms_season_cuts check (jsonb_typeof(season_cuts) = 'array');
exception when duplicate_object then null; end $$;

drop function if exists public.set_room_season_months(uuid, integer);

-- p_from is the first day of the season the new length starts with: the one
-- running today (ET, or 2027-01-01 before 2027) under the room's plan, if it
-- still takes in today at the new length, or the one after it. Anything else
-- (a finished season, a later one, a day off the plan) is refused, so no
-- finished season can be re-cut. A later cut still waiting is replaced.
create or replace function public.set_room_season_months(p_room uuid, p_months integer, p_from date)
returns public.rooms language plpgsql security definer set search_path = public as $$
declare
  me text := auth.uid()::text;
  r rooms;
  plan jsonb;
  n int;
  g int := 0;
  t int;
  base int;
  m int;
  cs int;
  ne int;
  pf int;
  today date := greatest((now() at time zone 'America/New_York')::date, date '2027-01-01');
begin
  if me is null then raise exception 'not signed in'; end if;
  if not public.is_account() then raise exception 'link an email first'; end if;
  if p_months is null or p_months not in (1, 2, 3, 4, 6, 12) then
    raise exception 'a season runs 1, 2, 3, 4, 6 or 12 months';
  end if;
  select * into r from rooms where id = p_room and owner_id = me for update;
  if r.id is null then raise exception 'only the room owner can change this'; end if;
  select coalesce(jsonb_agg(e order by e ->> 'from'), '[]'::jsonb) into plan
    from jsonb_array_elements(coalesce(r.season_cuts, '[]'::jsonb)) e;
  if jsonb_array_length(plan) = 0 then
    plan := jsonb_build_array(jsonb_build_object('from', '2027-01-01', 'months', r.season_months));
  end if;
  n := jsonb_array_length(plan);
  -- Months as one number: year * 12 + month - 1.
  t := extract(year from today)::int * 12 + extract(month from today)::int - 1;
  for i in 0 .. n - 1 loop
    if (extract(year from (plan -> i ->> 'from')::date)::int * 12 + extract(month from (plan -> i ->> 'from')::date)::int - 1) <= t then
      g := i;
    end if;
  end loop;
  base := extract(year from (plan -> g ->> 'from')::date)::int * 12 + extract(month from (plan -> g ->> 'from')::date)::int - 1;
  m := (plan -> g ->> 'months')::int;
  cs := base + ((t - base) / m) * m;
  ne := cs + m;
  if g + 1 < n then
    ne := least(ne, extract(year from (plan -> (g + 1) ->> 'from')::date)::int * 12 + extract(month from (plan -> (g + 1) ->> 'from')::date)::int - 1);
  end if;
  if p_from is null or extract(day from p_from) <> 1 then
    raise exception 'a new length starts with the season that is running or the next one';
  end if;
  pf := extract(year from p_from)::int * 12 + extract(month from p_from)::int - 1;
  if not ((pf = cs and t - cs < p_months) or pf = ne) then
    raise exception 'a new length starts with the season that is running or the next one';
  end if;
  select coalesce(jsonb_agg(e order by e ->> 'from'), '[]'::jsonb) into plan
    from jsonb_array_elements(plan) e where (e ->> 'from')::date < p_from;
  plan := plan || jsonb_build_array(jsonb_build_object('from', to_char(p_from, 'YYYY-MM-DD'), 'months', p_months));
  update rooms set season_months = p_months, season_cuts = plan where id = p_room returning * into r;
  return r;
end $$;

revoke all on function public.set_room_season_months(uuid, integer, date) from public, anon;
grant execute on function public.set_room_season_months(uuid, integer, date) to authenticated;

-- Rollback:
-- drop function if exists public.set_room_season_months(uuid, integer, date);
-- alter table public.rooms drop constraint if exists rooms_season_cuts;
-- alter table public.rooms drop constraint if exists rooms_season_months;
-- alter table public.rooms drop column if exists season_cuts;
-- alter table public.rooms drop column if exists season_months;
