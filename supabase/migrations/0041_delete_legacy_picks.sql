-- Account deletion must remove the pre-account picks that 0040 attributes
-- to the caller, not just their current ID. Do it in the same transaction
-- as the ordinary delete; applying this migration alone deletes no data.
-- The rest of the 0014 RPC, including its shared D&D login and stale-session
-- handling, is unchanged. No D&D records or legacy logins are deleted.

create or replace function public.delete_my_account()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me text := auth.uid()::text;
  pick_ids text[];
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

  -- Consume only the legacy links owned by this caller. Keep the old IDs
  -- for the pick and backup purge, even when the D&D login stays in place.
  with released as (
    delete from public.legacy_pick_ids where user_id = me returning old_id
  )
  select array[me] || array(select old_id from released) into pick_ids;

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
                           'bold_votes:voter', 'bold_calls:user_id', 'trivia_answers:user_id', 'survivor_picks:user_id', 'hedges:user_id', 'sim_guesses:user_id'] loop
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
