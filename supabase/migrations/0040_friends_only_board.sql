-- Boards are private: players see each other only when they share a room.
--
-- 0017 hides a pick until its bout locks, then showed it to anyone with the
-- app's public key: every player's name, picks and record, and every challenge
-- between two of them, were readable by a stranger who never signed in. The app
-- is for groups of friends and is about to be in the App Store, so from here:
--
--   picks       your own always; a roommate's once the bout locks (0017's rule,
--               unchanged); nobody else's, and nothing at all to the anon key
--   challenges  the two players, and anyone who shares a room with both
--   card_picked_bouts (0021: who has picked, never what)  you and roommates
--   a new challenge  from an email account, to someone it shares a room with
--
-- Rooms are the only way to be friends here (0006), and only email accounts
-- can be in one, so an anonymous session sees just its own rows.
--
-- legacy_pick_ids keeps a group's history whole. Before accounts, a phone that
-- lost its storage came back under a new user_id with the same nickname; those
-- old rows still count on the board and the belt. Each is mapped by hand to the
-- account it belongs to, and is visible to exactly whoever can see that account.
--
-- Our functions (service_role) and the SQL editor bypass all of this. ALTER
-- POLICY rather than DROP + CREATE: a DROP stalled through the connector (see
-- CLAUDE.md), and this never leaves a moment with no policy.

create table if not exists public.legacy_pick_ids (
  old_id   text primary key,
  user_id  text not null,
  check (old_id <> user_id)
);
alter table public.legacy_pick_ids enable row level security;   -- no policy: nobody reads it directly
revoke all on public.legacy_pick_ids from anon, authenticated;

-- Everyone whose picks the caller may see: themself, and (for an account)
-- everyone in a room with them, each with any legacy ids. SECURITY DEFINER so
-- the read of room_members doesn't recurse through its own policy.
create or replace function public.my_circle()
returns setof text language sql stable security definer set search_path = public as $$
  with seen as (
    select auth.uid()::text as id where auth.uid() is not null
    union
    select mate.user_id from room_members me join room_members mate on mate.room_id = me.room_id
     where me.user_id = auth.uid()::text and public.is_account()
  )
  select id from seen
  union
  select l.old_id from legacy_pick_ids l join seen on seen.id = l.user_id
$$;
revoke all on function public.my_circle() from public;
grant execute on function public.my_circle() to anon, authenticated;

alter policy picks_select on public.picks using (false);
alter policy picks_select_auth on public.picks using (
  (select auth.uid())::text = user_id
  or (
    user_id in (select public.my_circle())
    and (
      event_date < to_char(now() at time zone 'America/New_York' - interval '2 days', 'YYYY-MM-DD')
      or now() >= public.pick_lock_for(coalesce(promotion, 'ufc'), event_date, f1, f2) + interval '5 minutes'   -- LOCK_GRACE
    )
  )
);

alter policy challenges_select on public.challenges to authenticated using (
  (select auth.uid())::text in (challenger_id, target_id)
  or (challenger_id in (select public.my_circle()) and target_id in (select public.my_circle()))
);
alter policy challenges_insert on public.challenges with check (
  (select auth.uid())::text = challenger_id and target_id <> challenger_id
  and (select public.is_account())
  and target_id in (select public.my_circle())
);

create or replace function public.card_picked_bouts(p_date text)
returns table (user_id text, nickname text, f1 text, f2 text, updated_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.user_id, p.nickname, p.f1, p.f2, p.updated_at
    from picks p
   where p.event_date = p_date
     and coalesce(p.promotion, 'ufc') = 'ufc'
     and p.pick is not null and p.pick <> '' and p.pick <> '-'
     and p.user_id in (select public.my_circle())
$$;

-- An account that is deleted takes its legacy mapping with it.
create or replace function public.legacy_pick_ids_forget_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.legacy_pick_ids where user_id = old.id::text or old_id = old.id::text;
  return old;
end $$;
revoke all on function public.legacy_pick_ids_forget_user() from public, anon, authenticated;
do $$
begin
  if to_regclass('auth.users') is not null
     and not exists (select 1 from pg_trigger where tgname = 'legacy_pick_ids_forget_user') then
    create trigger legacy_pick_ids_forget_user after delete on auth.users
      for each row execute function public.legacy_pick_ids_forget_user();
  end if;
end $$;

-- ------------------------------------------------------------------- DOWN --
-- alter policy picks_select / picks_select_auth back to 0017's USING,
-- challenges_select to public using (true), challenges_insert to 0003's check,
-- card_picked_bouts to 0021's body, then:
-- drop trigger if exists legacy_pick_ids_forget_user on auth.users;
-- drop function if exists public.legacy_pick_ids_forget_user(), public.my_circle();
-- drop table if exists public.legacy_pick_ids;
