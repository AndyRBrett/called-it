-- One player name per account, held for good.
--
-- Until now a name was only a string on each pick, and "taken" meant somebody
-- else had it on a pick from the last two days (0017's nickname_taken). Any
-- phone could put any name on its picks, so two players could share one, and a
-- name came free the day after a card.
--
-- player_names holds one row per account: the name as shown (never the emoji,
-- which is an avatar anyone can share) and its key, which is what has to be
-- unique: capitals and spaces don't count. The unique index is the lock: of two
-- people claiming one name in the same instant, one gets it.
--
-- The rules a NEW name meets (the app's copy is `// names:start` in index.html,
-- check:usernames holds the two to the same answers): 3 to 20 characters;
-- letters, numbers, periods, underscores and hyphens, so no spaces and no
-- look-alike letters from another alphabet; at least one letter or number; not
-- a name that could pass for the app or its staff; not something the text
-- filter (0039) refuses. A name from before this migration that breaks them is
-- kept, and its owner can take it back after changing it, while it is free.
--
-- A write is never refused over a name. Every table that stores a player's name
-- has a trigger that puts the held name on the row, so an older copy of the app
-- still saves its picks and can't write somebody else's name:
--   * the held name, or one this account used before (another phone that hasn't
--     heard of the change): the held name goes on the row;
--   * a new name from an old copy's rename: taken over if it is free, tidied to
--     the rules first ("Big Mike" is Big_Mike); if it isn't free, the held name;
--   * an account with no name yet: the same, with a number on the end if taken.
--
-- Guests (no email) can check a name but don't hold one: they can't pick, and a
-- script making guest sign-ins must not be able to use up the names.
--
-- Needs 0015 (is_account), 0039 and 0040 (legacy_pick_ids: an old phone's rows
-- belong to the account they are mapped to, so they claim nothing). Re-apply
-- 0014 with it. Apply before the app that calls claim_name ships. Applying it
-- twice changes nothing.

create table if not exists public.player_names (
  user_id    text primary key,
  name       text not null,
  key        text not null unique,
  old_keys   text[] not null default '{}',   -- this account's former names, newest last
  updated_at timestamptz not null default now()
);
alter table public.player_names enable row level security;
revoke all on public.player_names from public, anon, authenticated;
grant select on public.player_names to authenticated;
drop policy if exists player_names_own on public.player_names;
create policy player_names_own on public.player_names for select to authenticated
  using (user_id = auth.uid()::text);

-- The name inside a stored nickname ("🥊 Alex" is Alex; an emoji alone is itself).
create or replace function public.name_part(nick text)
returns text language sql immutable set search_path = public as $$
  select coalesce(nullif(regexp_replace(btrim(coalesce(nick, '')),
    '^[\u200d\u203c-\u2bff\u3030\u303d\u3297\u3299\ufe0f\U0001F000-\U0001FAFF\U000E0020-\U000E007F]+\s*', ''), ''),
    btrim(coalesce(nick, '')))
$$;

-- What has to be unique: no capitals, no spaces, nothing invisible.
create or replace function public.name_key(p_name text)
returns text language sql immutable set search_path = public as $$
  select lower(regexp_replace(normalize(coalesce(p_name, ''), nfkc), '[\s\u00ad\u200b-\u200f\u2060\ufeff]+', '', 'g'))
$$;

-- The closest name the rules allow: accents off, spaces to underscores.
create or replace function public.name_tidy(p_name text)
returns text language sql immutable set search_path = public as $$
  select left(regexp_replace(regexp_replace(btrim(normalize(coalesce(p_name, ''), nfkd)), '\s+', '_', 'g'),
    '[^A-Za-z0-9._-]+', '', 'g'), 20)
$$;

-- Why a new name isn't allowed, or null: short, long, chars, reserved, words.
create or replace function public.name_problem(p_name text)
returns text language plpgsql immutable set search_path = public as $$
declare
  n text := coalesce(p_name, '');
  q text;
begin
  if n !~ '^[A-Za-z0-9._-]*$' then return 'chars'; end if;
  if char_length(n) < 3 then return 'short'; end if;
  if char_length(n) > 20 then return 'long'; end if;
  if n !~ '[A-Za-z0-9]' then return 'chars'; end if;
  -- Read the way a person would: 4dm1n is admin, Called_It is calledit.
  q := regexp_replace(translate(lower(n), '013457', 'oieast'), '[^a-z]', '', 'g');
  if q ~ '(^|[^b])admin|moderator|fightbot|calledit|official'
     or q in ('mod', 'mods', 'support', 'staff', 'system', 'help', 'helpdesk', 'root', 'owner', 'security',
              'team', 'bot', 'apple', 'ufc', 'pfl', 'rizin', 'everyone', 'nobody', 'you', 'guest', 'null', 'undefined') then
    return 'reserved';
  end if;
  if public.text_objectionable(n) or public.text_objectionable(regexp_replace(n, '[._-]+', '', 'g')) then return 'words'; end if;
  return null;
end $$;

-- A free name close to the one asked for.
create or replace function public.name_suggest(p_name text)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  t text := public.name_tidy(p_name);
  base text;
  c text;
begin
  if public.name_problem(t) is null and not exists (select 1 from player_names where key = public.name_key(t)) then return t; end if;
  base := left(regexp_replace(t, '[0-9._-]+$', ''), 16);
  if base = '' or public.name_problem(base || '22') is not null then base := 'Fighter'; end if;
  for i in 2..9999 loop
    c := base || i;
    if char_length(c) >= 3 and not exists (select 1 from player_names where key = public.name_key(c)) then return c; end if;
  end loop;
  return null;
end $$;

-- Can the caller have this name? {why: null} is yes. Otherwise why not, and a
-- free one to offer (try).
create or replace function public.check_name(p_name text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  n text := btrim(left(coalesce(p_name, ''), 60));
  k text := public.name_key(n);
  me text := coalesce(auth.uid()::text, '');
  mine player_names;
  why text;
begin
  select * into mine from player_names where user_id = me;
  if k = mine.key then return jsonb_build_object('why', null); end if;
  if exists (select 1 from player_names where key = k and user_id <> me) then why := 'taken';
  elsif k <> '' and k = any(mine.old_keys) then why := null;    -- your own former name, still free
  else why := public.name_problem(n); end if;
  if why is null then return jsonb_build_object('why', null); end if;
  return jsonb_build_object('why', why, 'try', public.name_suggest(n));
end $$;

-- Take it. held says it is this account's now; a guest's is only checked.
create or replace function public.claim_name(p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  n text := btrim(left(coalesce(p_name, ''), 60));
  k text := public.name_key(n);
  me text := auth.uid()::text;
  r jsonb;
begin
  if me is null then raise exception 'not signed in'; end if;
  r := public.check_name(n);
  if r ->> 'why' is not null then return r; end if;
  if not public.is_account() then return jsonb_build_object('why', null, 'name', n, 'held', false); end if;
  begin
    insert into player_names as p (user_id, name, key) values (me, n, k)
      on conflict (user_id) do update set name = excluded.name, key = excluded.key, updated_at = now(),
        old_keys = case when p.key = excluded.key then p.old_keys
          else (array_append(array_remove(p.old_keys, excluded.key), p.key))[greatest(1, cardinality(array_remove(p.old_keys, excluded.key)) - 18):] end;
  exception when unique_violation then      -- someone got there between the check and here
    return jsonb_build_object('why', 'taken', 'try', public.name_suggest(n));
  end;
  return jsonb_build_object('why', null, 'name', n, 'held', true);
end $$;

-- What an app from before this file asks. Its "no" reads "That name is taken".
create or replace function public.nickname_taken(p_name text, p_since text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.check_name(p_name) ->> 'why', '') not in ('', 'chars', 'long')
$$;

-- Puts the held name on a row. Arguments: the column with the player's id, and
-- the one with their name. Runs after text_filter (triggers fire by name).
create or replace function public.hold_player_name()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  j jsonb := to_jsonb(new);
  who text := j ->> tg_argv[0];
  nick text := btrim(coalesce(j ->> tg_argv[1], ''));
  part text;
  k text;
  t text;
  held text;
  held_key text;
  olds text[];
  own boolean;
begin
  if who is null or nick = '' then return new; end if;
  if tg_op = 'UPDATE' and (to_jsonb(old) ->> tg_argv[1]) is not distinct from (j ->> tg_argv[1]) then return new; end if;
  part := public.name_part(nick);
  k := public.name_key(part);
  own := who = auth.uid()::text and public.is_account();
  select p.name, p.key, p.old_keys into held, held_key, olds from player_names p where p.user_id = who;
  if own and held_key is distinct from k and not coalesce(k = any(olds), false) then
    t := public.name_tidy(part);
    if public.name_problem(t) is not null or exists (select 1 from player_names where key = public.name_key(t) and user_id <> who) then
      t := case when held is null then public.name_suggest(part) end;
    end if;
    for i in 1..5 loop
      exit when t is null;
      if (public.claim_name(t) ->> 'held')::boolean is true then held := t; exit; end if;
      t := case when held is null then public.name_suggest(part) end;
    end loop;
  end if;
  if held is null or held = part then return new; end if;
  return jsonb_populate_record(new, jsonb_build_object(tg_argv[1], left(nick, char_length(nick) - char_length(part)) || held));
end $$;

revoke all on function public.name_part(text), public.name_key(text), public.name_tidy(text), public.name_problem(text),
  public.name_suggest(text), public.check_name(text), public.claim_name(text), public.hold_player_name(),
  public.nickname_taken(text, text) from public, anon, authenticated;
grant execute on function public.check_name(text), public.nickname_taken(text, text) to anon, authenticated;
grant execute on function public.claim_name(text) to authenticated;

-- Everyone who has picked keeps the name they have now, whatever the rules say.
insert into public.player_names (user_id, name, key)
select user_id, name, public.name_key(name) from (
  select distinct on (user_id) user_id, public.name_part(nickname) as name, min(created_at) over (partition by user_id) as since
  from public.picks
  where user_id not in (select old_id from public.legacy_pick_ids) and btrim(coalesce(nickname, '')) not in ('', '-')
  order by user_id, updated_at desc nulls last) q
where public.name_key(name) <> ''
order by since
on conflict do nothing;

do $$
declare t text;
begin
  foreach t in array array['picks', 'push_subs', 'apns_devices', 'bold_calls', 'finish_calls', 'hedges', 'round_scores',
                           'sim_guesses', 'survivor_picks', 'trivia_answers', 'fantasy_picks', 'fantasy_queue'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists zz_player_name on public.%I', t);
      execute format('create trigger zz_player_name before insert or update on public.%I
                      for each row execute function public.hold_player_name(''user_id'', ''nickname'')', t);
    end if;
  end loop;
end $$;
drop trigger if exists zz_player_name on public.challenges;
create trigger zz_player_name before insert or update on public.challenges
  for each row execute function public.hold_player_name('challenger_id', 'challenger_name');
drop trigger if exists zz_player_name_target on public.challenges;
create trigger zz_player_name_target before insert or update on public.challenges
  for each row execute function public.hold_player_name('target_id', 'target_name');

-- An account that is deleted frees its name.
create or replace function public.player_names_forget_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.player_names where user_id = old.id::text;
  return old;
end $$;
revoke all on function public.player_names_forget_user() from public, anon, authenticated;
do $$
begin
  if to_regclass('auth.users') is not null
     and not exists (select 1 from pg_trigger where tgname = 'player_names_forget_user') then
    create trigger player_names_forget_user after delete on auth.users
      for each row execute function public.player_names_forget_user();
  end if;
end $$;

-- ------------------------------------------------------------------- DOWN --
-- Run 0017's nickname_taken again, then:
-- drop trigger if exists zz_player_name on public.picks;  (and each table above)
-- drop trigger if exists zz_player_name_target on public.challenges;
-- drop trigger if exists player_names_forget_user on auth.users;
-- drop function if exists public.player_names_forget_user(), public.hold_player_name(), public.claim_name(text),
--   public.check_name(text), public.name_suggest(text), public.name_problem(text), public.name_tidy(text),
--   public.name_key(text), public.name_part(text);
-- drop table if exists public.player_names;
