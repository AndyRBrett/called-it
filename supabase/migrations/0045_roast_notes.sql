-- Private background on the regulars, for the trash-talk prompt.
--
-- It used to be a constant in ai-breakdown, in a public repository. The rows
-- live only here: they are never in a migration, a test or a commit, and no
-- client role can read them. ai-breakdown reads them with the service key.
-- `aliases` are normalized nicknames (lowercase letters and digits only);
-- `note` is one short paragraph, starting with who it is about.
--
-- To add, change or remove someone, edit the table in the Supabase dashboard
-- (Table Editor, roast_notes). ai-breakdown picks it up within 10 minutes.
-- Apply before deploying the function that reads it; without the table or a
-- row, a roast is written with no background, as for any unknown nickname.

create table if not exists public.roast_notes (
  id      int generated always as identity primary key,
  aliases text[] not null check (cardinality(aliases) between 1 and 12),
  note    text not null check (char_length(note) between 1 and 1000)
);
alter table public.roast_notes enable row level security;
revoke all on public.roast_notes from public, anon, authenticated;
grant select on public.roast_notes to service_role;

-- Rollback:
-- drop table if exists public.roast_notes;
