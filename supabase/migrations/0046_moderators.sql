-- Who hears about a new player report.
--
-- content_reports (0013) is insert-only for the app and read in the dashboard,
-- so a report could sit there unseen. send-reminders now pushes each open one
-- to the accounts listed here (see reportNote there), once, naming neither the
-- players nor the text. Service role only: the app can't tell who a moderator
-- is, and being one opens nothing in the app. Rows are added by hand in the
-- dashboard; an account's row goes with the account.

create table if not exists public.moderators (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.moderators enable row level security;
revoke all on public.moderators from public, anon, authenticated;
grant select on public.moderators to service_role;

-- Rollback:
-- drop table if exists public.moderators;
