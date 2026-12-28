-- A room decides what counts for points (and round calls, a new thing to count).
--
-- A right winner is always 1 point. Everything else is now the room's choice on
-- that room's own board, belt, seasons and matchups: methods, underdogs, locks,
-- the Bonus Pick, round calls and Fight Night Bingo. All friends, challenges,
-- trophies and every other room keep the usual scoring.
--
-- rooms.scoring is the list of changes, oldest first. Each is what counts from a
-- card date on: {"from":"2027-01-16","m":true,"d":false,"l":true,"b":false,
-- "r":false,"bingo":[2,1,3]} (m methods, d underdogs, l locks, b Bonus Pick,
-- r round calls, bingo the points for a line, each extra line and a blackout).
-- Empty, the default, is the usual scoring, so no room changes until its owner
-- picks something. scoring.js reads it (scoringAt).
--
-- Nothing already fought is ever scored again: the server writes "from", never
-- the caller, and it is always tomorrow (ET) or later, and not before
-- 2027-01-01, so tonight's card and every finished one keep the rules they were
-- picked under. A change made again before it starts replaces the one waiting.
--
-- Owner only, through set_room_scoring(): the column is not in rooms' column
-- UPDATE grant (0006 grants name only). set_room_bingo_points (0035) stays for a
-- phone still running last week's app, and now writes the same list, so it can't
-- rescore a finished card either.
--
-- picks.round is the round a player calls a knockout or submission for, 1 to 5,
-- hidden until the bout locks and frozen after it like the rest of the pick.
--
-- Apply after 0012, 0024, 0035. Safe to run again. Rollback at the bottom.

alter table public.rooms add column if not exists scoring jsonb not null default '[]'::jsonb;
do $$ begin
  alter table public.rooms add constraint rooms_scoring_list check (jsonb_typeof(scoring) = 'array');
exception when duplicate_object then null; end $$;

alter table public.picks add column if not exists round smallint;
do $$ begin
  alter table public.picks add constraint picks_round_range check (round between 1 and 5);
exception when duplicate_object then null; end $$;

create or replace function public.set_room_scoring(p_room uuid, p_rules jsonb)
returns public.rooms language plpgsql security definer set search_path = public as $$
declare
  me text := auth.uid()::text;
  r rooms;
  k text;
  v jsonb;
  rules jsonb := '{}'::jsonb;
  was jsonb;
  kept jsonb;
  starts text := to_char(greatest((now() at time zone 'America/New_York')::date + 1, date '2027-01-01'), 'YYYY-MM-DD');
begin
  if me is null then raise exception 'not signed in'; end if;
  if not public.is_account() then raise exception 'link an email first'; end if;
  if p_rules is null or jsonb_typeof(p_rules) <> 'object' then raise exception 'bad scoring'; end if;
  foreach k in array array['m', 'd', 'l', 'b', 'r'] loop
    v := p_rules -> k;
    if v is null or jsonb_typeof(v) <> 'boolean' then raise exception 'bad scoring'; end if;
    rules := rules || jsonb_build_object(k, v);
  end loop;
  v := p_rules -> 'bingo';
  if v is null or jsonb_typeof(v) <> 'array' or jsonb_array_length(v) <> 3
     or not coalesce(v ->> 0 ~ '^[0-5]$' and v ->> 1 ~ '^[0-5]$' and v ->> 2 ~ '^[0-5]$', false) then
    raise exception 'bingo points run from 0 to 5';
  end if;
  rules := rules || jsonb_build_object('bingo', jsonb_build_array((v ->> 0)::int, (v ->> 1)::int, (v ->> 2)::int));

  select * into r from rooms where id = p_room and owner_id = me for update;
  if r.id is null then raise exception 'only the room owner can change this'; end if;

  -- What has started stays; what was still waiting is replaced.
  select coalesce(jsonb_agg(e order by e ->> 'from'), '[]'::jsonb) into kept
    from jsonb_array_elements(r.scoring) e where e ->> 'from' < starts;
  if jsonb_array_length(kept) > 0 then
    was := (kept -> -1) - 'from';
  else
    was := jsonb_build_object('m', true, 'd', true, 'l', true, 'b', true, 'r', false,
                              'bingo', jsonb_build_array(r.bingo_line, r.bingo_extra, r.bingo_blackout));
  end if;
  if rules <> was then
    if jsonb_array_length(kept) >= 200 then raise exception 'too many changes'; end if;
    kept := kept || jsonb_build_array(jsonb_build_object('from', starts) || rules);
  end if;
  update rooms set scoring = kept where id = p_room returning * into r;
  return r;
end $$;

revoke all on function public.set_room_scoring(uuid, jsonb) from public, anon;
grant execute on function public.set_room_scoring(uuid, jsonb) to authenticated;

create or replace function public.set_room_bingo_points(p_room uuid, p_line integer, p_extra integer, p_blackout integer)
returns public.rooms language plpgsql security definer set search_path = public as $$
declare me text := auth.uid()::text; r rooms; now_on jsonb;
begin
  if me is null then raise exception 'not signed in'; end if;
  if not public.is_account() then raise exception 'link an email first'; end if;
  if coalesce(p_line, 0) not between 0 and 5 or coalesce(p_extra, 0) not between 0 and 5 or coalesce(p_blackout, 0) not between 0 and 5 then
    raise exception 'bingo points run from 0 to 5';
  end if;
  select * into r from rooms where id = p_room and owner_id = me for update;
  if r.id is null then raise exception 'only the room owner can change this'; end if;
  now_on := case when jsonb_array_length(r.scoring) > 0 then r.scoring -> -1
                 else '{"m":true,"d":true,"l":true,"b":true,"r":false}'::jsonb end;
  return public.set_room_scoring(p_room, now_on
    || jsonb_build_object('bingo', jsonb_build_array(coalesce(p_line, 0), coalesce(p_extra, 0), coalesce(p_blackout, 0))));
end $$;

revoke all on function public.set_room_bingo_points(uuid, integer, integer, integer) from public, anon;
grant execute on function public.set_room_bingo_points(uuid, integer, integer, integer) to authenticated;

-- 0012's trigger function, with the round frozen beside the method.
create or replace function public.picks_enforce_lock()
returns trigger language plpgsql set search_path = public as $$
declare
  grace constant interval := interval '5 minutes';   -- LOCK_GRACE
  r public.picks;
  locked boolean;
begin
  -- Only what the app's users send is policed; our own functions (service_role)
  -- and security-definer RPCs (which run as the owner) are trusted.
  if current_user not in ('anon', 'authenticated') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  r := case when tg_op = 'DELETE' then old else new end;

  if tg_op = 'INSERT' then
    if now() >= pick_lock_for(new.promotion, new.event_date, new.f1, new.f2) + grace then
      return null;
    end if;
    if coalesce(new.promotion, 'ufc') = 'ufc' and now() >= card_first_bell(new.event_date) + grace then
      new.bonus_pick := (select p.bonus_pick from picks p
                          where p.user_id = new.user_id and p.event_date = new.event_date
                            and p.promotion = new.promotion
                          order by p.updated_at desc limit 1);
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if now() >= pick_lock_for(old.promotion, old.event_date, old.f1, old.f2) + grace then
      return null;
    end if;
    return old;
  end if;

  -- UPDATE: a locked bout keeps its pick, method, lock and identity. Moving a
  -- row onto a locked bout (or another promotion's) counts too, or f1/f2/promotion
  -- could carry a pick past the bell.
  locked := now() >= pick_lock_for(old.promotion, old.event_date, old.f1, old.f2) + grace
         or now() >= pick_lock_for(new.promotion, new.event_date, new.f1, new.f2) + grace;
  if locked then
    new.pick := old.pick;
    new.method := old.method;
    new.confidence := old.confidence;
    new.round := old.round;
    new.event_date := old.event_date;
    new.f1 := old.f1;
    new.f2 := old.f2;
    new.user_id := old.user_id;
    new.promotion := old.promotion;
  end if;
  if coalesce(old.promotion, 'ufc') = 'ufc' and now() >= card_first_bell(old.event_date) + grace then
    new.bonus_pick := old.bonus_pick;
  end if;
  return new;
end $$;

-- 0024's read, with the round. Its columns change, so it is made again.
drop function if exists public.room_early_picks(uuid, text);
create function public.room_early_picks(p_room uuid, p_date text)
returns table (user_id text, event_name text, event_date text, f1 text, f2 text, pick text, method text,
               confidence integer, nickname text, updated_at timestamptz, bonus_pick text, round smallint)
language sql stable security definer set search_path = public as $$
  select p.user_id, p.event_name, p.event_date, p.f1, p.f2, p.pick, p.method,
         p.confidence, p.nickname, p.updated_at, p.bonus_pick, p.round
    from picks p
    join room_members m on m.room_id = p_room and m.user_id = p.user_id
   where p.event_date = p_date
     and coalesce(p.promotion, 'ufc') = 'ufc'
     and public.is_room_member(p_room)
     and exists (select 1 from rooms r where r.id = p_room and r.show_picks)
$$;
revoke all on function public.room_early_picks(uuid, text) from public, anon;
grant execute on function public.room_early_picks(uuid, text) to authenticated;

-- Rollback (a room's changed scoring is lost, and with it every round call):
-- run 0012's picks_enforce_lock, 0024's room_early_picks (drop it first) and
-- 0035's set_room_bingo_points again, then:
-- drop function if exists public.set_room_scoring(uuid, jsonb);
-- alter table public.picks drop constraint if exists picks_round_range;
-- alter table public.picks drop column if exists round;
-- alter table public.rooms drop constraint if exists rooms_scoring_list;
-- alter table public.rooms drop column if exists scoring;
