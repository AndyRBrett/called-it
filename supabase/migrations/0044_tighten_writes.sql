-- Writes through the API do only what the app does.
--
-- Three core tables predate this folder (0000) and still carried the
-- dashboard's default grants, and 0003 let a challenge's sender fill in every
-- column. Nothing in the app needs any of that, so from here:
--
--   push_subs   a player's own delete (notifications off, sign out) really
--               removes the row. It needs a SELECT policy to find it: a DELETE
--               with a WHERE reads the row, and without one it matched nothing
--               and the subscription stayed until its next failed push. Only
--               user_id and endpoint are readable, never the push keys.
--   challenges  a new one always starts pending: who, which fight and the
--               stake are the sender's, the answer is only ever the target's
--               (challenges_update) and paid_* only mark_challenge_paid's.
--   picks, challenges  text columns have a length limit.
--   notif_log   no client role at all (it had no policy, so none could use it).
--
-- Every row already stored passes the new limits (checked 2026-12-24).
-- Idempotent. Rollback at the bottom.

drop policy if exists push_subs_select_own on public.push_subs;
create policy push_subs_select_own on public.push_subs for select to authenticated
  using ((select auth.uid())::text = user_id);
revoke all on public.push_subs from anon, authenticated;
grant select (user_id, endpoint), delete on public.push_subs to authenticated;

revoke all on public.notif_log from anon, authenticated;

revoke truncate, references, trigger on public.picks from anon, authenticated;
do $$
begin
  if to_regclass('public.roast_inbox') is not null then
    revoke truncate, references, trigger on public.roast_inbox from anon, authenticated;
  end if;
end $$;

revoke insert on public.challenges from anon, authenticated;
grant insert (challenger_id, challenger_name, target_id, target_name,
              event_date, event_name, f1, f2, stake) on public.challenges to authenticated;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'picks_text_length') then
    alter table public.picks add constraint picks_text_length check (
      char_length(user_id) <= 128 and char_length(event_date) <= 10 and char_length(event_name) <= 200
      and char_length(f1) <= 80 and char_length(f2) <= 80 and char_length(pick) <= 80
      and char_length(method) <= 40 and char_length(bonus_pick) <= 80);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'challenges_text_length') then
    alter table public.challenges add constraint challenges_text_length check (
      char_length(challenger_id) <= 128 and char_length(target_id) <= 128
      and char_length(challenger_name) <= 60 and char_length(target_name) <= 60
      and event_date ~ '^\d{4}-\d{2}-\d{2}$' and char_length(event_name) <= 200
      and char_length(f1) <= 80 and char_length(f2) <= 80 and char_length(stake) <= 200);
  end if;
end $$;

-- ------------------------------------------------------------------- DOWN --
-- alter table public.picks drop constraint if exists picks_text_length;
-- alter table public.challenges drop constraint if exists challenges_text_length;
-- grant insert on public.challenges to authenticated;
-- drop policy if exists push_subs_select_own on public.push_subs;
-- grant select, insert, update, delete on public.push_subs, public.notif_log to anon, authenticated;
