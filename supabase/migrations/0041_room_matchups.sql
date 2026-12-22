-- ===========================================================================
-- Room matchups: each card pairs a room's players, one against one
-- ===========================================================================
--
-- The app draws a card's matchups for a room when a member opens it, up to 35
-- days before the card and never once it has started. Who's in the draw: every
-- member who has picked a UFC card in the last 70 days, plus whoever is asking
-- (so opening the app puts you in). People who have met least are paired
-- first. With an odd number, one player faces the room (user_b is null: the
-- average of everyone else's points), and it goes to whoever has done that
-- least. Someone who turns up later takes that spot, or gets their own
-- matchup; a pair already drawn never changes unless one of them leaves the
-- room before the card starts.
--
-- Only who faces whom is stored. The app works out the scores, results and
-- season records from the picks and results it already has, by the board's own
-- scorer, so nothing here scores anything.
--
-- room_matchups(room, date) is the only way in: members only (is_room_member,
-- email accounts). It draws that card if it still can, then returns the room's
-- matchups between people who are still in it. Nothing in it says what anyone
-- picked.
--
-- Deleting an account removes its matchups (0014 and the trigger below), and
-- they go with their room.
--
-- Additive and safe in any deploy order: until this is applied the app shows
-- no matchups.
--
-- Apply, re-apply 0014_delete_account.sql, then run the check query in
-- CLAUDE.md. Rollback at the bottom.
-- ===========================================================================

create table if not exists public.room_matchups (
  room_id    uuid not null references public.rooms(id) on delete cascade,
  event_date text not null check (event_date ~ '^\d{4}-\d{2}-\d{2}$'),
  user_a     text not null,
  user_b     text check (user_b <> user_a),
  drawn_at   timestamptz not null default now(),
  primary key (room_id, event_date, user_a)
);
create unique index if not exists room_matchups_b
  on public.room_matchups (room_id, event_date, user_b) where user_b is not null;

alter table public.room_matchups enable row level security;   -- no policy: read through the function
revoke all on public.room_matchups from anon, authenticated;
grant select, insert, update, delete on public.room_matchups to service_role;

create or replace function public.room_matchups(p_room uuid, p_date text default null)
returns table (event_date text, user_a text, user_b text)
language plpgsql volatile security definer set search_path = public as $$
#variable_conflict use_column
declare
  me text := auth.uid()::text;
  today date := (now() at time zone 'America/New_York')::date;
  pool text[];
  cand text[];
  best text[];
  solo text;
  n int;
  cost bigint;
  low bigint;
begin
  if me is null or not public.is_room_member(p_room) then return; end if;

  if p_date ~ '^\d{4}-\d{2}-\d{2}$' and p_date between today::text and (today + 35)::text
     and now() < public.card_first_bell(p_date) then
    perform pg_advisory_xact_lock(hashtext('matchups:' || p_room::text));
    -- A pair where one has left the room is open again.
    delete from room_matchups x
     where x.room_id = p_room and x.event_date = p_date
       and (not exists (select 1 from room_members m where m.room_id = p_room and m.user_id = x.user_a)
         or (x.user_b is not null
             and not exists (select 1 from room_members m where m.room_id = p_room and m.user_id = x.user_b)));
    -- Everyone who should be in and has nobody to face yet.
    select array_agg(m.user_id) into pool from room_members m
     where m.room_id = p_room
       and (m.user_id = me or exists (
             select 1 from picks p where p.user_id = m.user_id and coalesce(p.promotion, 'ufc') = 'ufc'
                and p.event_date >= (today - 70)::text))
       and not exists (select 1 from room_matchups x where x.room_id = p_room and x.event_date = p_date
                          and m.user_id in (x.user_a, x.user_b));
    if pool is not null then
      delete from room_matchups x where x.room_id = p_room and x.event_date = p_date and x.user_b is null
        returning x.user_a into solo;
      if solo is not null then pool := pool || solo; end if;
      n := array_length(pool, 1);
      -- The best of 40 shuffles: fewest repeat meetings, and with an odd number
      -- the last one is whoever has faced the room least.
      for i in 1 .. 40 loop
        select array_agg(u order by random()) into cand from unnest(pool) u;
        select coalesce(sum(c.k * c.k), 0) into cost
          from generate_series(1, (n + 1) / 2) g,
               lateral (select count(*) as k from room_matchups x
                         where x.room_id = p_room
                           and case when 2 * g > n then x.user_a = cand[n] and x.user_b is null
                                    else (x.user_a = cand[2 * g - 1] and x.user_b = cand[2 * g])
                                      or (x.user_a = cand[2 * g] and x.user_b = cand[2 * g - 1]) end) c;
        if low is null or cost < low then low := cost; best := cand; end if;
        exit when low = 0;
      end loop;
      insert into room_matchups (room_id, event_date, user_a, user_b)
        select p_room, p_date, best[2 * g - 1], best[2 * g] from generate_series(1, n / 2) g;
      -- Facing the room needs a room to face.
      if n % 2 = 1 and exists (select 1 from room_matchups x where x.room_id = p_room and x.event_date = p_date) then
        insert into room_matchups (room_id, event_date, user_a) values (p_room, p_date, best[n]);
      end if;
    end if;
  end if;

  return query
    select x.event_date, x.user_a, x.user_b from room_matchups x
     where x.room_id = p_room
       and exists (select 1 from room_members m where m.room_id = p_room and m.user_id = x.user_a)
       and (x.user_b is null or exists (select 1 from room_members m where m.room_id = p_room and m.user_id = x.user_b))
     order by x.event_date, x.drawn_at, x.user_a;
end $$;

revoke all on function public.room_matchups(uuid, text) from public, anon;
grant execute on function public.room_matchups(uuid, text) to authenticated;

do $$
begin
  if to_regprocedure('public.refuse_deleted_account()') is not null then
    drop trigger if exists refuse_deleted_account on public.room_matchups;
    create trigger refuse_deleted_account before insert or update or delete on public.room_matchups
      for each row execute function public.refuse_deleted_account();
  end if;
end $$;

create or replace function public.room_matchups_forget_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.room_matchups where user_a = old.id::text or user_b = old.id::text;
  return old;
end $$;
revoke all on function public.room_matchups_forget_user() from public, anon, authenticated;

do $$
begin
  if to_regclass('auth.users') is not null then
    drop trigger if exists room_matchups_forget_user on auth.users;
    create trigger room_matchups_forget_user after delete on auth.users
      for each row execute function public.room_matchups_forget_user();
  end if;
end $$;

-- Rollback:
-- drop trigger if exists room_matchups_forget_user on auth.users;
-- drop function if exists public.room_matchups_forget_user();
-- drop function if exists public.room_matchups(uuid, text);
-- drop table if exists public.room_matchups;
