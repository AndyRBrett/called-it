-- What became of a lost challenge: the wheel spun, the punishment done.
--
-- The app counts, for each player, how often they were challenged, accepted,
-- spun the wheel and did what they lost. The first two are already in
-- `challenges`. 0023 kept the spin (paid_at / paid_spin) but took it from
-- either player, with nothing to say who, and never whether the punishment was
-- actually done.
--
-- challenge_marks is one row per player per challenge, and each player writes
-- only their own: mark_challenge() uses auth.uid(), never an argument. The
-- server can't tell who lost (0003: the outcome is worked out from the picks),
-- so it doesn't try: the app reads the loser's row and ignores the other one.
-- Whoever can see the challenge can see its marks, nobody else (0040).
--
-- mark_challenge_paid() stays for a phone still on the old app, and now writes
-- the caller's own row too, so nobody can put a spin on someone else's count.
-- What 0023 recorded before this stays where it is; the app counts it as the
-- loser's, the only player it ever offered the wheel to.
--
-- A challenge deleted with its player's account takes its marks along.
-- Apply after 0044. Re-runnable. Rollback at the bottom.

create table if not exists public.challenge_marks (
  challenge_id uuid not null references public.challenges(id) on delete cascade,
  user_id      text not null check (char_length(user_id) <= 128),
  spin         text check (char_length(spin) <= 80),   -- what the wheel landed on
  spun_at      timestamptz,
  done_at      timestamptz,
  primary key (challenge_id, user_id)
);
alter table public.challenge_marks enable row level security;
revoke all on public.challenge_marks from public, anon, authenticated;
grant select on public.challenge_marks to authenticated;
drop policy if exists challenge_marks_select on public.challenge_marks;
create policy challenge_marks_select on public.challenge_marks for select to authenticated
  using (exists (select 1 from public.challenges c where c.id = challenge_id));   -- challenges' own policy decides

-- p_spin: what the wheel landed on (kept from the first spin). p_done: true when
-- the punishment is done, false to take that back, null to leave it.
create or replace function public.mark_challenge(p_id uuid, p_spin text default null, p_done boolean default null)
returns boolean
language plpgsql security definer set search_path = public as $$
declare me text := auth.uid()::text; s text := nullif(left(trim(coalesce(p_spin, '')), 80), '');
begin
  if me is null or not exists (
    select 1 from challenges where id = p_id and status = 'accepted' and me in (challenger_id, target_id)) then
    return false;
  end if;
  insert into challenge_marks as m (challenge_id, user_id, spin, spun_at, done_at)
  values (p_id, me, s, case when p_spin is not null then now() end, case when p_done then now() end)
  on conflict (challenge_id, user_id) do update set
    spin    = case when m.spun_at is null then excluded.spin else m.spin end,
    spun_at = coalesce(m.spun_at, excluded.spun_at),
    done_at = case when p_done is null then m.done_at when p_done then coalesce(m.done_at, now()) end;
  return true;
end $$;
revoke all on function public.mark_challenge(uuid, text, boolean) from public, anon;
grant execute on function public.mark_challenge(uuid, text, boolean) to authenticated;

create or replace function public.mark_challenge_paid(p_id uuid, p_spin text)
returns boolean
language sql security definer set search_path = public as $$
  select public.mark_challenge(p_id, coalesce(p_spin, ''), null);
$$;
revoke all on function public.mark_challenge_paid(uuid, text) from public, anon;
grant execute on function public.mark_challenge_paid(uuid, text) to authenticated;

-- A wheel can carry a player's own words: the text filter (0039) reads them.
do $$
begin
  if to_regprocedure('public.refuse_objectionable()') is not null then
    drop trigger if exists text_filter on public.challenge_marks;
    create trigger text_filter before insert or update on public.challenge_marks
      for each row execute function public.refuse_objectionable('spin');
  end if;
end $$;

-- ------------------------------------------------------------------- DOWN --
-- drop table if exists public.challenge_marks;
-- drop function if exists public.mark_challenge(uuid, text, boolean);
-- mark_challenge_paid back to 0023's body.
