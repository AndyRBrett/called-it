-- Keep the 0037 function signature for older clients. Before the bout locks,
-- return the caller's guess and one count-only row per other room member's
-- guess. Null identity, nickname and ending cannot reveal a choice.
create or replace function public.room_sim_guesses(p_room uuid, p_date text)
returns table (user_id text, nickname text, f1 text, f2 text, ending smallint)
language sql stable security definer set search_path = public as $$
  select case when known.reveal then s.user_id end,
         case when known.reveal then s.nickname end,
         s.f1, s.f2,
         case when known.reveal then s.ending end
    from public.sim_guesses s
    join public.room_members m on m.room_id = p_room and m.user_id = s.user_id
    left join public.pick_locks l on l.event_date = s.event_date
     and l.a = least(lower(btrim(s.f1)), lower(btrim(s.f2)))
     and l.b = greatest(lower(btrim(s.f1)), lower(btrim(s.f2)))
   cross join lateral (
     select s.user_id = auth.uid()::text
       or l.lock_at <= now()
       or exists (
         select 1 from public.round_bells b
          where b.room_id = p_room and b.event_date = s.event_date
            and lower(b.f1) = lower(s.f1) and lower(b.f2) = lower(s.f2)
       )
       -- 0037 closes all submissions by midnight ET after the card, even
       -- for bouts without a synced schedule. Never use the card opener as
       -- evidence that the main event itself is ready to reveal.
       or (l.lock_at is null and s.event_date < to_char(now() at time zone 'America/New_York', 'YYYY-MM-DD'))
       as reveal
   ) known
   where s.event_date = p_date
     and public.is_room_member(p_room)
$$;

revoke all on function public.room_sim_guesses(uuid, text) from public, anon;
grant execute on function public.room_sim_guesses(uuid, text) to authenticated;
