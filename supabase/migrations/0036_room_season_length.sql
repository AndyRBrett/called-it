-- Leaderboard seasons (2027 on): a room's host picks how long its seasons run.
--
-- Seasons store nothing. A season is a stretch of calendar months, cut from
-- 2027-01-01 (1, 2, 3, 4, 6 or 12 months, so every year splits evenly), and
-- its standings are the board's own rows for those dates, so every phone
-- works out the same season, the same standings and the same champion.
-- Everything before 2027 is one season per year (2026 is its own, finished).
-- This is only the room's choice of length; the app's board (Everyone) uses
-- 2 months, the default here too.
--
-- Changing it re-cuts the room's seasons from its rows (nothing is lost:
-- past seasons are worked out again with the new length).
--
-- Owner only, through set_room_season_months(): the column is not in rooms'
-- column UPDATE grant (0006 grants name only).
--
-- Apply after 0006. Rollback at the bottom.

alter table public.rooms add column if not exists season_months smallint not null default 2;
do $$ begin
  alter table public.rooms add constraint rooms_season_months check (season_months in (1, 2, 3, 4, 6, 12));
exception when duplicate_object then null; end $$;

create or replace function public.set_room_season_months(p_room uuid, p_months integer)
returns public.rooms language plpgsql security definer set search_path = public as $$
declare me text := auth.uid()::text; r rooms;
begin
  if me is null then raise exception 'not signed in'; end if;
  if not public.is_account() then raise exception 'link an email first'; end if;
  if p_months is null or p_months not in (1, 2, 3, 4, 6, 12) then
    raise exception 'a season runs 1, 2, 3, 4, 6 or 12 months';
  end if;
  update rooms set season_months = p_months where id = p_room and owner_id = me returning * into r;
  if r.id is null then raise exception 'only the room owner can change this'; end if;
  return r;
end $$;

revoke all on function public.set_room_season_months(uuid, integer) from public, anon;
grant execute on function public.set_room_season_months(uuid, integer) to authenticated;

-- Rollback:
-- drop function if exists public.set_room_season_months(uuid, integer);
-- alter table public.rooms drop constraint if exists rooms_season_months;
-- alter table public.rooms drop column if exists season_months;
