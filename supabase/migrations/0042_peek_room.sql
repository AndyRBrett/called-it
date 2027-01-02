-- ===========================================================================
-- peek_room: what an invite link may say before you've signed in
-- ===========================================================================
--
-- Someone opening a room's invite link can now pick the next card on their
-- phone before they sign in. This tells the app the room's name and how many
-- people are in it, for the welcome screen, and nothing else: no nicknames, no
-- user ids, no picks, no records. Those stay with the room's members (0006,
-- 0040), and joining still takes an email account.
--
-- Only a full 10-character invite code answers. The old 6-character codes and
-- the 24-hour passwords are short enough to guess at with throwaway anonymous
-- sessions, which join_room's throttle (0008) never had to face, so for those
-- it says nothing and the app shows the welcome without a name. A wrong code
-- and an old one look the same.
--
-- Additive and safe in any deploy order. Rollback: drop function
-- public.peek_room(text);
-- ===========================================================================

create or replace function public.peek_room(p_code text)
returns table (name text, players integer)
language sql stable security definer set search_path = public as $$
  select r.name, (select count(*)::int from room_members m where m.room_id = r.id)
    from rooms r
   where auth.uid() is not null
     and p_code ~ '^[0-9A-HJKMNP-TV-Z]{10}$'
     and r.code = p_code
$$;

revoke all on function public.peek_room(text) from public, anon;
grant execute on function public.peek_room(text) to authenticated;
