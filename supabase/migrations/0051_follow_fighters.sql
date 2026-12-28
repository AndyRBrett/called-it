-- Fighters you follow.
--
-- The star on a fighter's page adds a name to user_prefs.follows. The row is
-- owner-only (0004's policies cover every column), so nobody else can see who
-- you follow, and it goes with the account (0014 deletes the whole row).
-- send-reminders reads it with the service key to say when a followed fighter
-- is booked, and on the day they fight; `follow` in notif_off turns that off.
--
-- Additive and safe in any deploy order: before this runs, the app's write
-- fails quietly (this phone's copy stands) and send-reminders skips the step.

alter table public.user_prefs
  add column if not exists follows text[] not null default '{}';

-- A short list of names: nothing else belongs here. Letters in any alphabet are
-- fine; markup, separators and control characters aren't.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'user_prefs_follows_shape') then
    alter table public.user_prefs add constraint user_prefs_follows_shape
      check (cardinality(follows) <= 30 and array_position(follows, null) is null
             and array_to_string(follows, '|') !~ '[[:cntrl:]<>{}"\\]'
             and length(array_to_string(follows, '|')) <= 1860);
  end if;
end $$;

-- One tap changes one name, on the server: a phone that hadn't seen another
-- phone's star would otherwise write its old list back over it.
create or replace function public.set_follow(fighter text, enabled boolean)
returns text[] language plpgsql security invoker set search_path = public as $$
declare me text := auth.uid()::text; who text := btrim(coalesce(fighter, '')); result text[];
begin
  if me is null then raise exception 'not signed in'; end if;
  if length(who) not between 2 and 60 or who ~ '[[:cntrl:]<>{}"\\|]' then raise exception 'bad name'; end if;
  insert into public.user_prefs (user_id, follows, updated_at)
    values (me, case when enabled then array[who] else '{}'::text[] end, now())
  on conflict (user_id) do update set
    follows = case
      when not coalesce(enabled, false) then array_remove(public.user_prefs.follows, who)
      when who = any(public.user_prefs.follows) then public.user_prefs.follows
      else array_append(public.user_prefs.follows, who) end,
    updated_at = now()
  returning follows into result;
  return result;
end $$;
revoke all on function public.set_follow(text, boolean) from public, anon;
grant execute on function public.set_follow(text, boolean) to authenticated;

-- Rollback:
-- drop function if exists public.set_follow(text, boolean);
-- alter table public.user_prefs drop constraint if exists user_prefs_follows_shape;
-- alter table public.user_prefs drop column if exists follows;
