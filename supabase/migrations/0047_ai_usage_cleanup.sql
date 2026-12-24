-- AI usage counts are kept 30 days, every day.
--
-- privacy.html promises 30 days for ai_usage (0009). ai_quota_take clears
-- older rows on about one call in a hundred, which on a quiet week can be
-- never. This does it once a day in the database (pg_cron, plain SQL: no
-- function to deploy and nothing to call). Scheduling the same name again
-- replaces the job. Skipped where pg_cron isn't installed (the test database).

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('ufc_ai_usage_cleanup', '17 9 * * *',
      'delete from public.ai_usage where day < (now() at time zone ''utc'')::date - 30');
  end if;
end $$;

-- Rollback:
-- select cron.unschedule('ufc_ai_usage_cleanup');
