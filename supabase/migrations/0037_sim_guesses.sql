-- ===========================================================================
-- Sim Showdown: call how the main event ends, race your room
-- ===========================================================================
--
-- From the Fight Sim sheet on a card's main event, each player calls how it
-- ends before it starts: a finish in round 1 to 5, or the distance (0). The
-- app scores it from the result (3 for the right round of a finish, 2 for the
-- distance on a decision or draw; a no contest voids it) and shows the room's
-- calls once the bout starts. A side game: never touches picks or standings.
--
-- sim_guesses: one row per player, card and bout. Writes only through
-- guess_sim_end(), which enforces:
--   - an email-linked account (is_account());
--   - a card dated from yesterday (Eastern) to two weeks ahead;
--   - an ending of 0 (the distance) to 5 (null clears the call);
--   - the bout hasn't started: its pick lock (0010's pick_lock_at) has not
--     passed and no round bell (0029) rang for it in any room the player is in;
--   - at most 30 calls per player per card.
-- A room's members read each other's calls through room_sim_guesses(room,
-- date), members only, like 0029's room_finish_calls.
--
-- Deleting an account: delete_my_account (0014, its lists now name
-- sim_guesses) and the triggers below remove its calls and refuse new rows
-- for a deleted account, as 0029 does.
--
-- Additive and safe in any deploy order: until this is applied the app keeps
-- calls on the device only and says the room game isn't on yet.
--
-- Paste into the Supabase SQL editor to apply (then re-apply 0014), and run
-- the check query in CLAUDE.md ("0037 sim showdown"). Rollback at the bottom.
-- ===========================================================================

create table if not exists public.sim_guesses (
  user_id    text not null,
  event_date text not null check (event_date ~ '^\d{4}-\d{2}-\d{2}$'),
  f1         text not null check (char_length(btrim(f1)) between 2 and 60),
  f2         text not null check (char_length(btrim(f2)) between 2 and 60),
  ending     smallint not null check (ending between 0 and 5),
  nickname   text check (nickname is null or char_length(nickname) <= 60),
  updated_at timestamptz not null default now(),
  primary key (user_id, event_date, f1, f2)
);
create index if not exists sim_guesses_date_idx on public.sim_guesses (event_date);

alter table public.sim_guesses enable row level security;

drop policy if exists sim_guesses_select_own on public.sim_guesses;
create policy sim_guesses_select_own on public.sim_guesses
  for select to authenticated using (user_id = auth.uid()::text);

revoke all on public.sim_guesses from anon, authenticated;
grant select on public.sim_guesses to authenticated;
grant select, insert, update, delete on public.sim_guesses to service_role;

create or replace function public.guess_sim_end(p_date text, p_f1 text, p_f2 text, p_end integer, p_nick text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  me text := auth.uid()::text;
  today date := (now() at time zone 'America/New_York')::date;
  a text := btrim(coalesce(p_f1, ''));
  b text := btrim(coalesce(p_f2, ''));
  t text;
begin
  if me is null then raise exception 'not signed in'; end if;
  if not public.is_account() then raise exception 'link an email first'; end if;
  if p_date is null or p_date !~ '^\d{4}-\d{2}-\d{2}$'
     or p_date::date < today - 1 or p_date::date > today + 14 then
    raise exception 'not this card';
  end if;
  if char_length(a) < 2 or char_length(a) > 60 or char_length(b) < 2 or char_length(b) > 60 or lower(a) = lower(b) then
    raise exception 'no such bout';
  end if;
  -- Stored alphabetically (case-insensitive), as 0029 does, so a flip in the
  -- scrape's order updates the same row.
  if lower(a) collate "C" > lower(b) collate "C" then t := a; a := b; b := t; end if;
  -- The bout's pick lock (0010: its scheduled start, else the card's first
  -- bell) closes calls with no live feed needed, and so does a bell.
  if now() >= public.pick_lock_at(p_date, a, b)
     or exists (select 1 from round_bells g join room_members m on m.room_id = g.room_id and m.user_id = me
                 where g.event_date = p_date and g.f1 = a and g.f2 = b) then
    raise exception 'bout started';
  end if;
  if p_end is null then
    delete from sim_guesses where user_id = me and event_date = p_date and f1 = a and f2 = b;
    return true;
  end if;
  if p_end < 0 or p_end > 5 then raise exception 'no such ending'; end if;
  perform pg_advisory_xact_lock(hashtext('simguess:' || me || ':' || p_date));
  if not exists (select 1 from sim_guesses where user_id = me and event_date = p_date and f1 = a and f2 = b)
     and (select count(*) from sim_guesses where user_id = me and event_date = p_date) >= 30 then
    raise exception 'too many calls';
  end if;
  insert into sim_guesses (user_id, event_date, f1, f2, ending, nickname, updated_at)
  values (me, p_date, a, b, p_end, nullif(left(btrim(coalesce(p_nick, '')), 60), ''), now())
  on conflict (user_id, event_date, f1, f2)
  do update set ending = excluded.ending, nickname = excluded.nickname, updated_at = now();
  return true;
end $$;

-- A room's calls for one card date: members only.
create or replace function public.room_sim_guesses(p_room uuid, p_date text)
returns table (user_id text, nickname text, f1 text, f2 text, ending smallint)
language sql stable security definer set search_path = public as $$
  select s.user_id, s.nickname, s.f1, s.f2, s.ending
    from sim_guesses s
    join room_members m on m.room_id = p_room and m.user_id = s.user_id
   where s.event_date = p_date
     and public.is_room_member(p_room)
$$;

revoke all on function public.guess_sim_end(text, text, text, integer, text),
  public.room_sim_guesses(uuid, text) from public, anon;
grant execute on function public.guess_sim_end(text, text, text, integer, text),
  public.room_sim_guesses(uuid, text) to authenticated;

do $$
begin
  if to_regprocedure('public.refuse_deleted_account()') is not null then
    drop trigger if exists refuse_deleted_account on public.sim_guesses;
    create trigger refuse_deleted_account before insert or update on public.sim_guesses
      for each row execute function public.refuse_deleted_account();
  end if;
end $$;

create or replace function public.sim_guesses_forget_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.sim_guesses where user_id = old.id::text;
  return old;
end $$;
revoke all on function public.sim_guesses_forget_user() from public, anon, authenticated;

do $$
begin
  if to_regclass('auth.users') is not null then
    drop trigger if exists sim_guesses_forget_user on auth.users;
    create trigger sim_guesses_forget_user after delete on auth.users
      for each row execute function public.sim_guesses_forget_user();
  end if;
end $$;

-- Rollback:
-- drop trigger if exists sim_guesses_forget_user on auth.users;
-- drop function if exists public.sim_guesses_forget_user();
-- drop function if exists public.room_sim_guesses(uuid, text);
-- drop function if exists public.guess_sim_end(text, text, text, integer, text);
-- drop table if exists public.sim_guesses;
