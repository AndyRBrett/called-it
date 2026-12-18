-- Text filter for what one player types and others read (App Store guideline
-- 1.2): nicknames, room names, challenge stakes and names, bold calls.
--
-- public.text_objectionable() is the third copy of the rule in
-- supabase/functions/_shared/textfilter.js (read that file's header for what
-- it blocks and why swearing isn't on the list); check:filter holds the three
-- copies to the same lists and the same answers. The word lists are ROT13.
--
-- public.refuse_objectionable() is one trigger function for every table a
-- player writes text into, given the columns to check as trigger arguments.
-- It polices only what the app's users send (the anon or authenticated role,
-- directly or through a security-definer RPC, read from the request's JWT);
-- our own functions (service_role) and the SQL editor pass. On UPDATE it
-- checks only a column whose value changed, so an old row never blocks an
-- unrelated update (a pick's lock, a nickname elsewhere).
--
-- Applied by hand, like every migration here; then run the check query in
-- CLAUDE.md. Before applying, no existing nickname, room name or stake
-- matched (checked against production 2026-12-18).

create or replace function public.text_objectionable(t text)
returns boolean
language plpgsql immutable
set search_path = public as $$
declare
  rot  constant text := 'avttre avttn avttnu avtyrg fnaqavttre puvax tbbx fcvp fcvpx jrgonpx ornare xvxr xlxr pbba wvtnobb cbepuzbaxrl enturnq gbjryurnq cnxv puvanzna mvccreurnq qntb urro tbyyvjbt snttbg snt qlxr genaal furznyr ergneq ergneqrq gneq encr encrq encvfg crqb crqbcuvyr cnrqb cnrqbcuvyr zbyrfgre anmv uvgyre urvy xxx fvrturvy juvgrcbjre';
  rot_strong constant text := 'avttre avttn snttbg jrgonpx cbepuzbaxrl wvtnobb fvrturvy juvgrcbjre mvccreurnq gbjryurnq enturnq crqbcuvyr cnrqbcuvyr';
  abc  constant text := 'abcdefghijklmnopqrstuvwxyz';
  nop  constant text := 'nopqrstuvwxyzabcdefghijklm';
  norm text;
  words text[];
  w text;
  sw text;
  term text;
  st text;
  joined text;
begin
  if t is null then return false; end if;
  norm := translate(lower(t),
    'áàâäãåéèêëíìîïóòôöõúùûüñçÁÀÂÄÃÅÉÈÊËÍÌÎÏÓÒÔÖÕÚÙÛÜÑÇ013457@$!|',
    'aaaaaaeeeeiiiiooooouuuuncaaaaaaeeeeiiiiooooouuuuncoieastasii');
  words := array_remove(regexp_split_to_array(norm, '[^a-z]+'), '');
  if coalesce(array_length(words, 1), 0) = 0 then return false; end if;
  foreach w in array words loop
    sw := regexp_replace(w, '(.)\1+', '\1', 'g');
    foreach term in array string_to_array(translate(rot, abc, nop), ' ') loop
      if w = term or w = term || 's' or w = term || 'es' then return true; end if;
      st := regexp_replace(term, '(.)\1+', '\1', 'g');
      if sw <> w and char_length(st) >= 4 and (sw = st or sw = st || 's') then return true; end if;
    end loop;
  end loop;
  joined := array_to_string(words, '');
  foreach term in array string_to_array(translate(rot_strong, abc, nop), ' ') loop
    if position(term in joined) > 0 then return true; end if;
  end loop;
  return false;
end $$;

grant execute on function public.text_objectionable(text) to anon, authenticated, service_role;

create or replace function public.refuse_objectionable()
returns trigger
language plpgsql
set search_path = public as $$
declare
  claims text := nullif(current_setting('request.jwt.claims', true), '');
  who text;
  col text;
  n jsonb := to_jsonb(new);
  o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
begin
  who := case when claims is null then null else claims::jsonb ->> 'role' end;
  if current_user not in ('anon', 'authenticated')
     and coalesce(who, '') not in ('anon', 'authenticated') then
    return new;
  end if;
  foreach col in array tg_argv loop
    if o is not null and (n ->> col) is not distinct from (o ->> col) then continue; end if;
    if public.text_objectionable(n ->> col) then
      raise exception 'objectionable text'
        using errcode = '22023', hint = 'That wording isn''t allowed. Try something else.';
    end if;
  end loop;
  return new;
end $$;

drop trigger if exists text_filter on public.picks;
create trigger text_filter before insert or update on public.picks
  for each row execute function public.refuse_objectionable('nickname');
drop trigger if exists text_filter on public.push_subs;
create trigger text_filter before insert or update on public.push_subs
  for each row execute function public.refuse_objectionable('nickname');
drop trigger if exists text_filter on public.apns_devices;
create trigger text_filter before insert or update on public.apns_devices
  for each row execute function public.refuse_objectionable('nickname');
drop trigger if exists text_filter on public.rooms;
create trigger text_filter before insert or update on public.rooms
  for each row execute function public.refuse_objectionable('name');
drop trigger if exists text_filter on public.challenges;
create trigger text_filter before insert or update on public.challenges
  for each row execute function public.refuse_objectionable('challenger_name', 'target_name', 'stake');
drop trigger if exists text_filter on public.bold_calls;
create trigger text_filter before insert or update on public.bold_calls
  for each row execute function public.refuse_objectionable('nickname', 'call');
drop trigger if exists text_filter on public.fantasy_picks;
create trigger text_filter before insert or update on public.fantasy_picks
  for each row execute function public.refuse_objectionable('nickname');
drop trigger if exists text_filter on public.fantasy_queue;
create trigger text_filter before insert or update on public.fantasy_queue
  for each row execute function public.refuse_objectionable('nickname');
drop trigger if exists text_filter on public.round_scores;
create trigger text_filter before insert or update on public.round_scores
  for each row execute function public.refuse_objectionable('nickname');
drop trigger if exists text_filter on public.finish_calls;
create trigger text_filter before insert or update on public.finish_calls
  for each row execute function public.refuse_objectionable('nickname');
drop trigger if exists text_filter on public.trivia_answers;
create trigger text_filter before insert or update on public.trivia_answers
  for each row execute function public.refuse_objectionable('nickname');
drop trigger if exists text_filter on public.survivor_picks;
create trigger text_filter before insert or update on public.survivor_picks
  for each row execute function public.refuse_objectionable('nickname');
drop trigger if exists text_filter on public.hedges;
create trigger text_filter before insert or update on public.hedges
  for each row execute function public.refuse_objectionable('nickname');
drop trigger if exists text_filter on public.sim_guesses;
create trigger text_filter before insert or update on public.sim_guesses
  for each row execute function public.refuse_objectionable('nickname');
