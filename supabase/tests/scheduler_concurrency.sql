-- PC-S3-06 concurrent-run check. ISOLATED test project only. Start this SAME script in two separate sessions
-- within a second of each other (two SQL editor tabs, or two parallel connections). Like scheduler_stress.sql it is one
-- statement that always ends with an exception, so nothing is kept.
--
-- Each session runs the scheduler for every plan, then holds its transaction open for 4 seconds. The scheduler takes a
-- transaction-wide advisory lock, so the second session must WAIT for the first to finish before it can generate.
-- Expected: one session reports wait_ms near 0, the other reports wait_ms of about 4000 or more, and both pass.
-- Duplicates are then impossible: the waiting run only starts after the first run's rows exist (in production, where the
-- first run commits) and UNIQUE (plan_id, scheduled_date) with ON CONFLICT DO NOTHING is the final guard.

do $$
declare
  v_start timestamptz := clock_timestamp();
  v_locked timestamptz;
  r jsonb;
begin
  r := public.generate_maintenance_jobs(null, date '2026-12-11');
  v_locked := clock_timestamp();
  if (select count(*) from (select plan_id, scheduled_date from public.maintenance_jobs group by 1, 2 having count(*) > 1) x) <> 0 then
    raise exception 'FAILED duplicate visit for a plan and date';
  end if;
  perform pg_sleep(4);
  raise exception 'CONCURRENCY RUN PASSED (rolled back): %', jsonb_build_object(
    'pid', pg_backend_pid(),
    'started', to_char(v_start, 'HH24:MI:SS.MS'),
    'generate_done', to_char(v_locked, 'HH24:MI:SS.MS'),
    'wait_and_generate_ms', round(extract(epoch from v_locked - v_start) * 1000),
    'inserted', r -> 'inserted');
end;
$$;
