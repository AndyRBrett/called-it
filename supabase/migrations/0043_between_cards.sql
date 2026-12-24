-- ===========================================================================
-- Between cards: the daily mystery fighter's scores, and season calls
-- ===========================================================================
--
-- mystery_scores: how many clues each player needed for a day's mystery
-- fighter (0 = didn't get it). The app builds the puzzle itself, the same one
-- on every phone, so nothing here holds an answer. The first score a player
-- sends for a day stands. circle_mystery(day) is the only way to read them:
-- that day and the six before it, for the reader and the people they share a
-- room with (my_circle(), 0040). Scores older than 40 days go when their owner
-- next plays.
--
-- season_calls: before a room's season has its first card, each member calls
-- who wins it and who comes last. call_season() takes them until that card's
-- first bell (card_bells, 0010) and never after; room_season_calls() shows a
-- member their own call at once and everyone's only once the season has
-- started, so nobody copies. Bragging rights only: no points.
--
-- Both need an email account. No names are stored: the app already knows its
-- roommates. Deleting an account removes its rows (0014 and the trigger
-- below), and calls go with their room.
--
-- Additive and safe in any deploy order: until this is applied the mystery
-- fighter is played on the phone alone and season calls don't show.
--
-- Apply, re-apply 0014_delete_account.sql, then run the check query in
-- CLAUDE.md. Rollback at the bottom.
-- ===========================================================================

create table if not exists public.mystery_scores (
  user_id   text not null,
  day       text not null check (day ~ '^\d{4}-\d{2}-\d{2}$'),
  clues     smallint not null check (clues between 0 and 5),
  played_at timestamptz not null default now(),
  primary key (user_id, day)
);

create table if not exists public.season_calls (
  room_id   uuid not null references public.rooms(id) on delete cascade,
  season    text not null check (season ~ '^\d{4}-\d{2}-01$'),
  user_id   text not null,
  champ     text not null,
  last      text check (last <> champ),
  called_at timestamptz not null default now(),
  primary key (room_id, season, user_id)
);

-- No policies: both are read and written through the functions.
alter table public.mystery_scores enable row level security;
alter table public.season_calls enable row level security;
revoke all on public.mystery_scores, public.season_calls from anon, authenticated;
grant select, insert, update, delete on public.mystery_scores, public.season_calls to service_role;

create or replace function public.save_mystery(p_day text, p_clues integer)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  me text := auth.uid()::text;
  today date := (now() at time zone 'UTC')::date;
begin
  if me is null then raise exception 'not signed in'; end if;
  if not public.is_account() then raise exception 'link an email first'; end if;
  -- A day either side: the day is the player's own.
  if p_day is null or p_day not in ((today - 1)::text, today::text, (today + 1)::text) then raise exception 'not today'; end if;
  if p_clues is null or p_clues < 0 or p_clues > 5 then raise exception 'no such score'; end if;
  insert into mystery_scores (user_id, day, clues) values (me, p_day, p_clues) on conflict do nothing;
  delete from mystery_scores where user_id = me and day < (today - 40)::text;
  return true;
end $$;

create or replace function public.circle_mystery(p_day text)
returns table (user_id text, day text, clues smallint)
language sql stable security definer set search_path = public as $$
  select s.user_id, s.day, s.clues from mystery_scores s
   where p_day ~ '^\d{4}-\d{2}-\d{2}$'
     and s.day between (p_day::date - 6)::text and p_day
     and s.user_id in (select public.my_circle())
$$;

-- Whether a season still has its first card to come. `season` is its first day.
create or replace function public.season_open(p_season text)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from card_bells b where b.event_date >= p_season and b.first_bell <= now())
$$;

create or replace function public.call_season(p_room uuid, p_season text, p_champ text, p_last text default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  me text := auth.uid()::text;
  today date := (now() at time zone 'America/New_York')::date;
begin
  if me is null then raise exception 'not signed in'; end if;
  if not public.is_room_member(p_room) then raise exception 'not in this room'; end if;
  -- The one about to start, or just started with no card yet.
  if p_season is null or p_season !~ '^\d{4}-\d{2}-01$'
     or p_season not between (today - 62)::text and (today + 62)::text then raise exception 'no such season'; end if;
  if not public.season_open(p_season) then raise exception 'season started'; end if;
  if p_champ is null then
    delete from season_calls where room_id = p_room and season = p_season and user_id = me;
    return true;
  end if;
  if p_champ = p_last then raise exception 'pick two people'; end if;
  if not exists (select 1 from room_members m where m.room_id = p_room and m.user_id = p_champ)
     or (p_last is not null and not exists (select 1 from room_members m where m.room_id = p_room and m.user_id = p_last)) then
    raise exception 'not in this room';
  end if;
  insert into season_calls (room_id, season, user_id, champ, last) values (p_room, p_season, me, p_champ, p_last)
  on conflict (room_id, season, user_id) do update set champ = excluded.champ, last = excluded.last, called_at = now();
  return true;
end $$;

-- Who has called, and what: other people's calls stay null until it starts.
create or replace function public.room_season_calls(p_room uuid, p_season text)
returns table (user_id text, champ text, last text, open boolean)
language sql stable security definer set search_path = public as $$
  select c.user_id,
         case when c.user_id = auth.uid()::text or not o.open then c.champ end,
         case when c.user_id = auth.uid()::text or not o.open then c.last end,
         o.open
    from season_calls c
    join room_members m on m.room_id = c.room_id and m.user_id = c.user_id
    cross join (select public.season_open(p_season) as open) o
   where c.room_id = p_room and c.season = p_season
     and public.is_room_member(p_room)
$$;

revoke all on function public.save_mystery(text, integer), public.circle_mystery(text), public.season_open(text),
  public.call_season(uuid, text, text, text), public.room_season_calls(uuid, text) from public, anon, authenticated;
grant execute on function public.save_mystery(text, integer), public.circle_mystery(text),
  public.call_season(uuid, text, text, text), public.room_season_calls(uuid, text) to authenticated;

do $$
declare t text;
begin
  if to_regprocedure('public.refuse_deleted_account()') is not null then
    foreach t in array array['mystery_scores', 'season_calls'] loop
      execute format('drop trigger if exists refuse_deleted_account on public.%I', t);
      execute format('create trigger refuse_deleted_account before insert or update or delete on public.%I
                      for each row execute function public.refuse_deleted_account()', t);
    end loop;
  end if;
end $$;

create or replace function public.between_cards_forget_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.mystery_scores where user_id = old.id::text;
  delete from public.season_calls where old.id::text in (user_id, champ, last);
  return old;
end $$;
revoke all on function public.between_cards_forget_user() from public, anon, authenticated;

do $$
begin
  if to_regclass('auth.users') is not null then
    drop trigger if exists between_cards_forget_user on auth.users;
    create trigger between_cards_forget_user after delete on auth.users
      for each row execute function public.between_cards_forget_user();
  end if;
end $$;

-- Rollback:
-- drop trigger if exists between_cards_forget_user on auth.users;
-- drop function if exists public.between_cards_forget_user(), public.room_season_calls(uuid, text),
--   public.call_season(uuid, text, text, text), public.season_open(text), public.circle_mystery(text), public.save_mystery(text, integer);
-- drop table if exists public.season_calls, public.mystery_scores;
