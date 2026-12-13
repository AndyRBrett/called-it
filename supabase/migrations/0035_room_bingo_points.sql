-- A room's host can make Fight Night Bingo pay on the room's board.
--
-- Bingo itself stores nothing (a card is drawn from the player's id and the
-- card's date, and the marks come from results), so this is only the room's
-- rule: how many points a card's first bingo is worth (bingo_line), each line
-- after it (bingo_extra) and a blackout of all 16 squares (bingo_blackout),
-- each 0 to 5. All three 0 is off, the default, so no room changes until its
-- owner switches it on. bingo_since is the first card date (ET, YYYY-MM-DD)
-- that counts: the day before the switch is flipped on, so a host who turns it
-- on after midnight or the morning after still counts that night's card, and
-- nothing older is rescored. Changing the amounts keeps the date; switching
-- off clears it, and switching on again starts a new one.
--
-- Picks score exactly as before. The app adds the bonus on that room's board
-- only (scoring.js bingoRule / bingoBonusPts); the main board, the belt, the
-- Lab and every other room never see it.
--
-- Owner only, through set_room_bingo_points(): the columns are not in rooms'
-- column UPDATE grant (0006 grants name only).
--
-- Apply after 0006. Rollback at the bottom.

alter table public.rooms add column if not exists bingo_line smallint not null default 0;
alter table public.rooms add column if not exists bingo_extra smallint not null default 0;
alter table public.rooms add column if not exists bingo_blackout smallint not null default 0;
alter table public.rooms add column if not exists bingo_since text;

create or replace function public.set_room_bingo_points(p_room uuid, p_line integer, p_extra integer, p_blackout integer)
returns public.rooms language plpgsql security definer set search_path = public as $$
declare me text := auth.uid()::text; r rooms; l int := coalesce(p_line, 0); x int := coalesce(p_extra, 0); b int := coalesce(p_blackout, 0);
begin
  if me is null then raise exception 'not signed in'; end if;
  if not public.is_account() then raise exception 'link an email first'; end if;
  if l not between 0 and 5 or x not between 0 and 5 or b not between 0 and 5 then
    raise exception 'bingo points run from 0 to 5';
  end if;
  update rooms set bingo_line = l, bingo_extra = x, bingo_blackout = b,
         bingo_since = case
           when l + x + b = 0 then null
           when bingo_line + bingo_extra + bingo_blackout > 0 and bingo_since is not null then bingo_since
           else to_char((now() at time zone 'America/New_York')::date - 1, 'YYYY-MM-DD')
         end
   where id = p_room and owner_id = me returning * into r;
  if r.id is null then raise exception 'only the room owner can change this'; end if;
  return r;
end $$;

revoke all on function public.set_room_bingo_points(uuid, integer, integer, integer) from public, anon;
grant execute on function public.set_room_bingo_points(uuid, integer, integer, integer) to authenticated;

-- Rollback:
-- drop function if exists public.set_room_bingo_points(uuid, integer, integer, integer);
-- alter table public.rooms drop column if exists bingo_since;
-- alter table public.rooms drop column if exists bingo_blackout;
-- alter table public.rooms drop column if exists bingo_extra;
-- alter table public.rooms drop column if exists bingo_line;
