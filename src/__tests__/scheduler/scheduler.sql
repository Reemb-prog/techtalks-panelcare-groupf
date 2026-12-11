-- PC-S2-05 scheduler tests. Run in the SQL editor of the ISOLATED test project, after all migrations and
-- supabase/seed.sql. Everything runs in one transaction and is rolled back: nothing is kept.
-- Steps B-J run as the database owner with a pinned business date (2026-12-11); step K impersonates real users.
-- On the first failing check the script stops with an error that starts with "FAILED".

begin;

do $$
begin
  if (select count(*) from public.maintenance_jobs) <> 9 or (select count(*) from public.maintenance_plans) <> 5 then
    raise exception 'FAILED setup: run supabase/seed.sql on a freshly reset test project first.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- A. D05 golden dates (same table as docs/CONTRACTS.md and src/lib/__tests__/recurrence.test.ts)
-- ---------------------------------------------------------------------------
do $$
declare
  v date[];
begin
  v := array(select private.plan_occurrences('2027-01-31', 1, '2027-01-31', date '2027-01-31' + 90));
  if v <> array['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']::date[] then raise exception 'FAILED A.1 monthly from Jan 31: %', v; end if;
  v := array(select private.plan_occurrences('2028-01-31', 1, '2028-02-01', date '2028-02-01' + 30));
  if v <> array['2028-02-29']::date[] then raise exception 'FAILED A.2 leap-year February: %', v; end if;
  v := array(select private.plan_occurrences('2028-02-29', 12, '2029-01-01', date '2029-01-01' + 90));
  if v <> array['2029-02-28']::date[] then raise exception 'FAILED A.3 yearly from Feb 29 (non-leap): %', v; end if;
  v := array(select private.plan_occurrences('2028-02-29', 12, '2032-01-01', date '2032-01-01' + 90));
  if v <> array['2032-02-29']::date[] then raise exception 'FAILED A.4 yearly from Feb 29 (leap): %', v; end if;
  v := array(select private.plan_occurrences('2026-11-30', 3, '2026-11-20', date '2026-11-20' + 120));
  if v <> array['2026-11-30', '2027-02-28']::date[] then raise exception 'FAILED A.5 quarterly from Nov 30: %', v; end if;
  v := array(select private.plan_occurrences('2026-11-18', 3, '2026-11-20', date '2026-11-20' + 90));
  if cardinality(v) <> 0 then raise exception 'FAILED A.6 window end is exclusive: %', v; end if;
  v := array(select private.plan_occurrences('2026-11-17', 3, '2026-11-20', date '2026-11-20' + 90));
  if v <> array['2027-02-17']::date[] then raise exception 'FAILED A.7 last day inside the window: %', v; end if;
  -- From the ORIGINAL anchor: Jan 31 + 2 months is Mar 31, not Feb 28 + 1 month.
  v := array(select private.plan_occurrences('2026-01-31', 1, '2026-02-01', '2026-04-01'));
  if v <> array['2026-02-28', '2026-03-31']::date[] then raise exception 'FAILED A.8 no drift after a clamped month: %', v; end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- B. First run on 2026-12-11: window [2026-12-11, 2027-03-11)
--    plan 1 (monthly from Jan 31): 12-31 exists, 01-31 and 02-28 new. plan 2 (quarterly from Mar 15): 12-15 exists.
--    plan 3 paused. plan 4 (yearly from Nov 25): nothing in window. plan 5 (monthly from Feb 20): 12-20 exists, 01-20 and 02-20 new.
-- ---------------------------------------------------------------------------
do $$
declare
  r jsonb := public.generate_maintenance_jobs(null, '2026-12-11');
begin
  if (r ->> 'inserted')::int <> 4 or (r ->> 'skipped')::int <> 3 or (r ->> 'cancelled')::int <> 0 or jsonb_array_length(r -> 'conflicts') <> 0 then
    raise exception 'FAILED B.1 first run counts: %', r;
  end if;
  if r ->> 'businessDate' <> '2026-12-11' or r ->> 'windowEnd' <> '2027-03-11' or (r ->> 'failed')::int <> 0 then raise exception 'FAILED B.2 run dates: %', r; end if;
  if not exists (select 1 from public.scheduler_runs where id = (r ->> 'runId')::uuid and inserted = 4 and run_trigger = 'cron' and requested_by is null) then
    raise exception 'FAILED B.3 run log row missing';
  end if;
  if (select array_agg(scheduled_date order by scheduled_date) from public.maintenance_jobs where created_at = now())
     <> array['2027-01-20', '2027-01-31', '2027-02-20', '2027-02-28']::date[] then
    raise exception 'FAILED B.4 wrong dates inserted';
  end if;
  if exists (select 1 from public.maintenance_jobs where created_at = now() and (status <> 'scheduled' or technician_id is not null)) then
    raise exception 'FAILED B.5 new visits must be scheduled and unassigned';
  end if;
  if exists (select 1 from public.maintenance_jobs where plan_id = '00000006-0000-4000-8000-000000000003') then raise exception 'FAILED B.6 paused plan got visits'; end if;
end;
$$;

-- C. Repeated run: nothing new, no duplicate.
do $$
declare
  r jsonb := public.generate_maintenance_jobs(null, '2026-12-11');
begin
  if (r ->> 'inserted')::int <> 0 or (r ->> 'skipped')::int <> 7 then raise exception 'FAILED C.1 repeated run must insert nothing: %', r; end if;
  if (select count(*) from public.maintenance_jobs) <> 13 then raise exception 'FAILED C.2 expected 13 visits after two runs'; end if;
  begin
    insert into public.maintenance_jobs (plan_id, system_id, scheduled_date)
    values ('00000006-0000-4000-8000-000000000001', '00000004-0000-4000-8000-000000000001', '2027-01-31');
    raise exception 'FAILED C.3 duplicate (plan, date) accepted';
  exception when unique_violation then null;
  end;
end;
$$;

-- D. A rescheduled visit still covers its original date and is not cancelled for being on another date.
do $$
declare
  r jsonb;
begin
  update public.maintenance_jobs set scheduled_date = '2027-02-05', last_change_reason = 'Customer request'
    where plan_id = '00000006-0000-4000-8000-000000000001' and scheduled_date = '2027-01-31';
  r := public.generate_maintenance_jobs('00000006-0000-4000-8000-000000000001', '2026-12-11');
  if (r ->> 'inserted')::int <> 0 or (r ->> 'cancelled')::int <> 0 then raise exception 'FAILED D.1 rescheduled visit re-created or cancelled: %', r; end if;
  if exists (select 1 from public.maintenance_jobs where plan_id = '00000006-0000-4000-8000-000000000001' and scheduled_date = '2027-01-31') then
    raise exception 'FAILED D.2 original date was generated again';
  end if;
end;
$$;

-- E. A visit a coordinator cancelled stays cancelled.
do $$
declare
  r jsonb;
begin
  update public.maintenance_jobs set status = 'cancelled', last_change_reason = 'Customer away' where id = '00000007-0000-4000-8000-000000000003';
  r := public.generate_maintenance_jobs('00000006-0000-4000-8000-000000000001', '2026-12-11');
  if (select status from public.maintenance_jobs where id = '00000007-0000-4000-8000-000000000003') <> 'cancelled' or (r ->> 'inserted')::int <> 0 then
    raise exception 'FAILED E.1 coordinator cancellation was undone: %', r;
  end if;
  update public.maintenance_jobs set status = 'scheduled', last_change_reason = 'Customer back' where id = '00000007-0000-4000-8000-000000000003';
end;
$$;

-- F. Plan edited (monthly -> every 2 months from Jan 31): only 2027-01-31 stays valid in the window.
do $$
declare
  r jsonb;
begin
  update public.maintenance_plans set interval_months = 2 where id = '00000006-0000-4000-8000-000000000001';
  r := public.generate_maintenance_jobs('00000006-0000-4000-8000-000000000001', '2026-12-11');
  if (r ->> 'inserted')::int <> 0 or (r ->> 'skipped')::int <> 1 or (r ->> 'cancelled')::int <> 2 then raise exception 'FAILED F.1 edit counts: %', r; end if;
  if (select status from public.maintenance_jobs where id = '00000007-0000-4000-8000-000000000003') <> 'cancelled'
     or (select last_change_reason from public.maintenance_jobs where id = '00000007-0000-4000-8000-000000000003') <> 'Scheduler: plan schedule changed (revision 2)' then
    raise exception 'FAILED F.2 invalid visit not cancelled with an audit reason';
  end if;
  if (select status from public.maintenance_jobs where plan_id = '00000006-0000-4000-8000-000000000001' and scheduled_date = '2027-02-05') <> 'scheduled' then
    raise exception 'FAILED F.3 rescheduled visit for a still-valid occurrence was cancelled';
  end if;
  if not exists (select 1 from public.maintenance_job_events where job_id = '00000007-0000-4000-8000-000000000003' and event = 'cancelled' and reason like 'Scheduler:%') then
    raise exception 'FAILED F.4 cancellation not audited';
  end if;
end;
$$;

-- G. Edit reverted: the visits the scheduler cancelled come back (no second row).
do $$
declare
  r jsonb;
begin
  update public.maintenance_plans set interval_months = 1 where id = '00000006-0000-4000-8000-000000000001';
  r := public.generate_maintenance_jobs('00000006-0000-4000-8000-000000000001', '2026-12-11');
  if (r ->> 'inserted')::int <> 2 or (r ->> 'skipped')::int <> 1 or (r ->> 'cancelled')::int <> 0 then raise exception 'FAILED G.1 revert counts: %', r; end if;
  if (select status from public.maintenance_jobs where id = '00000007-0000-4000-8000-000000000003') <> 'scheduled' then raise exception 'FAILED G.2 visit not reactivated'; end if;
  if (select count(*) from public.maintenance_jobs where plan_id = '00000006-0000-4000-8000-000000000001') <> 5 then raise exception 'FAILED G.3 reactivation created a second row'; end if;
  if not exists (select 1 from public.maintenance_job_events where job_id = '00000007-0000-4000-8000-000000000003' and event = 'reactivated' and reason like 'Scheduler: visit valid again%') then
    raise exception 'FAILED G.4 reactivation not audited';
  end if;
end;
$$;

-- H. Assigned and in-progress visits the plan no longer produces are kept and reported as conflicts.
do $$
declare
  r jsonb;
begin
  update public.maintenance_plans set interval_months = 4 where id = '00000006-0000-4000-8000-000000000002';
  r := public.generate_maintenance_jobs('00000006-0000-4000-8000-000000000002', '2026-12-11');
  if jsonb_array_length(r -> 'conflicts') <> 1 or r -> 'conflicts' -> 0 ->> 'reason' <> 'assigned_job_no_longer_valid'
     or r -> 'conflicts' -> 0 ->> 'jobId' <> '00000007-0000-4000-8000-000000000005' or r -> 'conflicts' -> 0 ->> 'scheduledDate' <> '2026-12-15' then
    raise exception 'FAILED H.1 assigned conflict: %', r;
  end if;
  if (select status from public.maintenance_jobs where id = '00000007-0000-4000-8000-000000000005') <> 'assigned' then raise exception 'FAILED H.2 assigned visit was changed'; end if;

  update public.maintenance_jobs set status = 'assigned', technician_id = '00000001-0000-4000-8000-000000000003' where id = '00000007-0000-4000-8000-000000000008';
  update public.maintenance_jobs set status = 'in_progress' where id = '00000007-0000-4000-8000-000000000008';
  update public.maintenance_plans set interval_months = 7 where id = '00000006-0000-4000-8000-000000000005';
  r := public.generate_maintenance_jobs('00000006-0000-4000-8000-000000000005', '2026-12-11');
  if jsonb_array_length(r -> 'conflicts') <> 1 or r -> 'conflicts' -> 0 ->> 'reason' <> 'in_progress_job_no_longer_valid' or (r ->> 'cancelled')::int <> 2 then
    raise exception 'FAILED H.3 in-progress conflict and cancellations: %', r;
  end if;
end;
$$;

-- I. A completed visit the plan no longer produces is never touched.
do $$
declare
  v_id uuid := (select id from public.maintenance_jobs where plan_id = '00000006-0000-4000-8000-000000000001' and scheduled_date = '2027-02-05');
  r jsonb;
begin
  update public.maintenance_jobs set status = 'assigned', technician_id = '00000001-0000-4000-8000-000000000002' where id = v_id;
  update public.maintenance_jobs set status = 'in_progress' where id = v_id;
  perform set_config('panelcare.completing_job', v_id::text, true);
  update public.maintenance_jobs set status = 'completed', completed_at = now() where id = v_id;
  perform set_config('panelcare.completing_job', '', true);

  update public.maintenance_plans set anchor_date = '2026-02-15', interval_months = 2 where id = '00000006-0000-4000-8000-000000000001';
  r := public.generate_maintenance_jobs('00000006-0000-4000-8000-000000000001', '2026-12-11');
  if (select status from public.maintenance_jobs where id = v_id) <> 'completed' then raise exception 'FAILED I.1 completed visit changed'; end if;
  if (r ->> 'inserted')::int <> 2 or (r ->> 'cancelled')::int <> 2 or jsonb_array_length(r -> 'conflicts') <> 0 then
    raise exception 'FAILED I.2 anchor change counts (new 12-15 and 02-15; cancel 12-31 and 02-28): %', r;
  end if;
end;
$$;

-- J. Paused plan and unknown plan.
do $$
declare
  r jsonb := public.generate_maintenance_jobs('00000006-0000-4000-8000-000000000003', '2026-12-11');
begin
  if (r ->> 'inserted')::int <> 0 or exists (select 1 from public.maintenance_jobs where plan_id = '00000006-0000-4000-8000-000000000003') then
    raise exception 'FAILED J.1 paused plan generated visits: %', r;
  end if;
  begin
    perform public.generate_maintenance_jobs('00000006-0000-4000-8000-0000000000ff', '2026-12-11');
    raise exception 'FAILED J.2 unknown plan accepted';
  exception when sqlstate 'PT404' then null;
  end;
end;
$$;

-- ---------------------------------------------------------------------------
-- K. Who may run it
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000001-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;
do $$
begin
  begin
    perform public.generate_maintenance_jobs();
    raise exception 'FAILED K.1 technician generated visits';
  exception when sqlstate 'PT403' then null;
  end;
end;
$$;

reset role;
select set_config('request.jwt.claims', '{"sub":"00000001-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
do $$
declare
  r jsonb;
begin
  begin
    perform public.generate_maintenance_jobs(null, '2027-06-01');
    raise exception 'FAILED K.2 coordinator chose the business date';
  exception when sqlstate 'PT403' then null;
  end;
  r := public.generate_maintenance_jobs();
  if r ->> 'businessDate' <> to_char((now() at time zone 'Asia/Beirut')::date, 'YYYY-MM-DD') then raise exception 'FAILED K.3 business date is not today in Beirut: %', r; end if;
  if not exists (select 1 from public.scheduler_runs where id = (r ->> 'runId')::uuid and run_trigger = 'manual' and requested_by = '00000001-0000-4000-8000-000000000001') then
    raise exception 'FAILED K.4 manual run not logged with its coordinator';
  end if;
end;
$$;

reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
do $$
declare
  r jsonb := public.generate_maintenance_jobs(null, '2026-12-11');
begin
  if not exists (select 1 from public.scheduler_runs where id = (r ->> 'runId')::uuid and run_trigger = 'cron') then raise exception 'FAILED K.5 service-role run not logged as cron'; end if;
end;
$$;

reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
do $$
begin
  begin
    perform public.generate_maintenance_jobs();
    raise exception 'FAILED K.6 anonymous user generated visits';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
rollback;

select 'ALL SCHEDULER CHECKS PASSED (every change was rolled back)' as result;
