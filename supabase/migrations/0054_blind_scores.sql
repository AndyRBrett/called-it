-- ===========================================================================
-- Blind Card: how your friends did on today's five
-- ===========================================================================
--
-- blind_scores: how many of the day's five each player called right. The app
-- deals the fights itself, the same five on every phone, so nothing here holds
-- a fight or a name. The first score a player sends for a day stands.
-- circle_blind(day) is the only way to read them: that day and the six before
-- it, for the reader and the people they share a room with (my_circle(), 0040).
-- Scores older than 40 days go when their owner next plays. No points anywhere.
--
-- The same shape as mystery_scores (0043). Needs an email account: someone
-- without one plays on their phone alone, and today's score goes up when they
-- sign in. Deleting an account removes its rows (0014 and the trigger below).
--
-- Additive and safe in any deploy order: until this is applied Blind Card is
-- played on the phone alone.
--
-- Apply, re-apply 0014_delete_account.sql, then run the check query in
-- CLAUDE.md. Rollback at the bottom.
-- ===========================================================================

create table if not exists public.blind_scores (
  user_id   text not null,
  day       text not null check (day ~ '^\d{4}-\d{2}-\d{2}$'),
  hits      smallint not null check (hits between 0 and 5),
  played_at timestamptz not null default now(),
  primary key (user_id, day)
);

-- No policies: read and written through the functions.
alter table public.blind_scores enable row level security;
revoke all on public.blind_scores from public, anon, authenticated;
grant select, insert, update, delete on public.blind_scores to service_role;

create or replace function public.save_blind(p_day text, p_hits integer)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  me text := auth.uid()::text;
  today date := (now() at time zone 'UTC')::date;
begin
  if me is null then raise exception 'not signed in'; end if;
  if not public.is_account() then raise exception 'link an email first'; end if;
  -- A day either side: the day is the player's own.
  if p_day is null or p_day not in ((today - 1)::text, today::text, (today + 1)::text) then raise exception 'not today'; end if;
  if p_hits is null or p_hits < 0 or p_hits > 5 then raise exception 'no such score'; end if;
  insert into blind_scores (user_id, day, hits) values (me, p_day, p_hits) on conflict do nothing;
  delete from blind_scores where user_id = me and day < (today - 40)::text;
  return true;
end $$;

create or replace function public.circle_blind(p_day text)
returns table (user_id text, day text, hits smallint)
language sql stable security definer set search_path = public as $$
  select s.user_id, s.day, s.hits from blind_scores s
   where p_day ~ '^\d{4}-\d{2}-\d{2}$'
     and s.day between (p_day::date - 6)::text and p_day
     and s.user_id in (select public.my_circle())
$$;

revoke all on function public.save_blind(text, integer), public.circle_blind(text) from public, anon, authenticated;
grant execute on function public.save_blind(text, integer), public.circle_blind(text) to authenticated;

do $$
begin
  if to_regprocedure('public.refuse_deleted_account()') is not null then
    drop trigger if exists refuse_deleted_account on public.blind_scores;
    create trigger refuse_deleted_account before insert or update or delete on public.blind_scores
      for each row execute function public.refuse_deleted_account();
  end if;
end $$;

create or replace function public.blind_forget_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.blind_scores where user_id = old.id::text;
  return old;
end $$;
revoke all on function public.blind_forget_user() from public, anon, authenticated;

do $$
begin
  if to_regclass('auth.users') is not null then
    drop trigger if exists blind_forget_user on auth.users;
    create trigger blind_forget_user after delete on auth.users
      for each row execute function public.blind_forget_user();
  end if;
end $$;

-- Rollback:
-- drop trigger if exists blind_forget_user on auth.users;
-- drop function if exists public.blind_forget_user(), public.circle_blind(text), public.save_blind(text, integer);
-- drop table if exists public.blind_scores;
