-- Delete my account, for real. Apple (guideline 5.1.1(v)) requires an app that
-- lets people create an account to let them delete it from inside the app:
-- the account itself, not just some of its rows.
--
-- The app's old "Delete forever" removed picks, the push subscription, prefs,
-- rooms and blocks one REST call at a time, and left behind the login itself
-- (auth.users, with a linked email), every challenge the player was part of,
-- their AI usage rows (one per day, 30 days) and their wrong room-code tries.
-- This does all of it in one transaction, as the database owner, for the
-- signed-in caller only (auth.uid(); it takes no arguments, so it can't be
-- pointed at anyone else).
--
-- Kept on purpose: content_reports the player FILED (a moderation record,
-- which the privacy policy says), and reports filed ABOUT them. Gone: blocks
-- they made, and blocks others made of them (a dead uid blocks nothing).
--
-- Runs as the owner, so the pick lock (0010) lets the picks through, as it
-- does delete_my_picks. Deleting from auth.users cascades to Supabase's own
-- identities, sessions and refresh tokens, so the caller's token stops
-- working: the app clears local state and reloads into a fresh account.
--
-- One login can belong to two apps. D&D Table Live keeps its tables (dnd_*)
-- in this same Supabase project and signs in with the same email logins, so
-- deleting the login would delete that app's games too (dnd_rooms and
-- dnd_hosts cascade from auth.users). When any dnd_* table still names the
-- caller, this deletes every row of THIS app's above, keeps the login for the
-- other app, and records the deletion in account_deletions: the guard below
-- then refuses this app's writes from any session started before it, so a
-- phone still signed in can't sync deleted picks back, while D&D's tables,
-- sessions and rows are never read beyond that yes-or-no check, nor changed.
-- A login nothing else uses is deleted exactly as before.
--
-- Apply BEFORE the app that calls it ships: the app has no fallback (a
-- partial delete reported as a full one would be the app stating something
-- false about its own deletion), so until this exists "Delete forever" fails
-- with a "try again" message. Rollback at the bottom.

-- When an account was deleted while its login stayed for another app. Only
-- the time: the row exists so the guard below can tell a session from before
-- the delete from a fresh sign-in. Service role only (RLS on, no policies).
create table if not exists public.account_deletions (
  user_id uuid primary key,
  deleted_at timestamptz not null default now()
);
alter table public.account_deletions enable row level security;
revoke all on public.account_deletions from public, anon, authenticated;

-- True when the caller's login was kept for another app and this token's
-- session began before this app's account was deleted (a phone still signed
-- in from before). A refreshed token keeps its session_id, so only a fresh
-- sign-in counts as after; with no session to go by, the token's issue time
-- decides, and no time at all counts as before. Not callable by users.
create or replace function public.account_session_stale()
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  gone timestamptz;
  began timestamptz;
  sid text;
begin
  if auth.uid() is null then return false; end if;
  select deleted_at into gone from public.account_deletions where user_id = auth.uid();
  if gone is null then return false; end if;
  sid := nullif(auth.jwt() ->> 'session_id', '');
  if sid is not null and to_regclass('auth.sessions') is not null then
    execute 'select created_at from auth.sessions where id = $1::uuid' into began using sid;
  end if;
  if began is null and coalesce(auth.jwt() ->> 'iat', '') ~ '^[0-9]+$' then
    began := to_timestamp((auth.jwt() ->> 'iat')::double precision);
  end if;
  return began is null or began < gone;
end $$;
revoke all on function public.account_session_stale() from public, anon, authenticated;

create or replace function public.delete_my_account()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me text := auth.uid()::text;
  pick_ids text[] := array[me];
  out jsonb := '{}'::jsonb;
  n integer;
  t text;
  col record;
  shared boolean := false;
begin
  if me is null then raise exception 'not signed in'; end if;
  -- A session from before an earlier delete can't delete what a fresh
  -- sign-in has added since, nor move the deletion time past it.
  if public.account_session_stale() then raise exception 'account deleted'; end if;

  -- 0014 also runs before 0040 on fresh databases. Once its mapping table
  -- exists, take only this caller's old IDs and consume those links together
  -- with the picks and rollback copies, even if the D&D login stays.
  if to_regclass('public.legacy_pick_ids') is not null then
    with released as (
      delete from public.legacy_pick_ids where user_id = me returning old_id
    )
    select pick_ids || array(select old_id from released) into pick_ids;
  end if;
  delete from picks where user_id = any(pick_ids);
  get diagnostics n = row_count;
  out := out || jsonb_build_object('picks', n);
  delete from push_subs where user_id = me;          get diagnostics n = row_count; out := out || jsonb_build_object('push_subs', n);
  delete from challenges where challenger_id = me or target_id = me;
                                                     get diagnostics n = row_count; out := out || jsonb_build_object('challenges', n);

  -- Tables a later migration added: present on any install that has applied
  -- it, absent (and skipped) on one that hasn't.
  foreach t in array array['user_prefs:user_id', 'room_members:user_id', 'rooms:owner_id',
                           'user_blocks:blocker_id', 'user_blocks:blocked_id',
                           'ai_usage:user_id', 'room_join_misses:user_id',
                           'roast_inbox:recipient_id', 'invite_codes:user_id',
                           'invites:invitee_id', 'invites:inviter_id',
                           'apns_devices:user_id', 'fantasy_picks:user_id', 'fantasy_queue:user_id',
                           'round_scores:user_id', 'finish_calls:user_id',
                           'bold_votes:voter', 'bold_calls:user_id', 'trivia_answers:user_id', 'survivor_picks:user_id', 'hedges:user_id', 'sim_guesses:user_id', 'room_matchups:user_a', 'room_matchups:user_b', 'mystery_scores:user_id', 'blind_scores:user_id', 'season_calls:user_id', 'season_calls:champ', 'season_calls:last', 'player_names:user_id'] loop
    if to_regclass('public.' || split_part(t, ':', 1)) is not null then
      execute format('delete from public.%I where %I = $1', split_part(t, ':', 1), split_part(t, ':', 2)) using me;
      get diagnostics n = row_count;
      out := out || jsonb_build_object(replace(t, ':', '.'), n);
    end if;
  end loop;

  -- Rollback snapshots of picks (docs/ROLLBACK.md) hold the same personal
  -- data; a deleted account must not survive in one.
  for t in select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
           where s.nspname = 'public' and c.relkind = 'r' and c.relname like 'picks\_backup\_%' loop
    execute format('delete from public.%I where user_id = any($1)', t) using pick_ids;
  end loop;

  -- The login itself. Only a real auth uid has one. Kept, with the deletion
  -- recorded, while D&D Table Live still uses it (see the header).
  for col in select table_name, column_name from information_schema.columns
           where table_schema = 'public' and table_name like 'dnd\_%' and data_type = 'uuid'
             and column_name in ('user_id', 'host_id', 'account', 'added_by', 'saved_by', 'updated_by') loop
    execute format('select exists (select 1 from public.%I where %I = $1)', col.table_name, col.column_name)
      into shared using auth.uid();
    exit when shared;
  end loop;
  if shared then
    insert into public.account_deletions (user_id) values (auth.uid())
      on conflict (user_id) do update set deleted_at = now();
    out := out || jsonb_build_object('login', 0, 'login_kept', 'shared with another app');
  elsif to_regclass('auth.users') is not null then
    delete from auth.users where id = auth.uid();
    get diagnostics n = row_count; out := out || jsonb_build_object('login', n);
  end if;
  return out;
end $$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- A deleted account stays deleted. Deleting auth.users ends its sessions and
-- refresh tokens, but an access JWT already issued (another phone still
-- signed in) is stateless and stays valid until it expires (up to an hour),
-- and every RLS policy here authorizes on auth.uid() alone. Without this, that
-- phone could write picks, prefs, a room or a challenge straight back,
-- personal data the user was just told was deleted. So every table the app
-- writes as the user refuses a write whose auth.uid() no longer has a login.
-- A trigger, not a policy: rooms and seats are written by SECURITY DEFINER
-- RPCs (create_room / join_room) that RLS never sees. auth.uid() is null for
-- our own functions (service role), which pass. The function returns
-- trigger, so it can't be called as an RPC. A login kept for D&D Table Live
-- (account_deletions) refuses a session started before the delete
-- (account_session_stale), deletes included, so an old phone can't erase
-- what a fresh sign-in has added since.
create or replace function public.refuse_deleted_account()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- A delete only checks the session: removing the login cascades into these
  -- tables after the login row is already gone, and that must go through.
  if auth.uid() is not null and (
       (tg_op <> 'DELETE' and to_regclass('auth.users') is not null
          and not exists (select 1 from auth.users where id = auth.uid()))
       or public.account_session_stale()) then
    raise exception 'account deleted';
  end if;
  return coalesce(new, old);
end $$;
revoke all on function public.refuse_deleted_account() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['picks', 'user_prefs', 'challenges', 'rooms', 'room_members',
                           'user_blocks', 'content_reports', 'push_subs', 'room_join_misses',
                           'roast_inbox', 'invite_codes', 'invites', 'fantasy_picks', 'fantasy_queue', 'round_scores', 'finish_calls',
                           'bold_calls', 'bold_votes', 'trivia_answers', 'survivor_picks', 'hedges', 'sim_guesses', 'room_matchups', 'mystery_scores', 'blind_scores', 'season_calls', 'player_names'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists refuse_deleted_account on public.%I', t);
      execute format('create trigger refuse_deleted_account before insert or update or delete on public.%I
                      for each row execute function public.refuse_deleted_account()', t);
    end if;
  end loop;
end $$;

-- Rollback:
-- drop trigger if exists refuse_deleted_account on public.picks;  (and each table above)
-- drop function if exists public.refuse_deleted_account();
-- drop function if exists public.account_session_stale();
-- drop function if exists public.delete_my_account();
-- drop table if exists public.account_deletions;
