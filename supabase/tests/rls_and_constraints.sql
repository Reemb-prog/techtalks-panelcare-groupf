-- PC-S2-01 policy and constraint tests. Run in the SQL editor of the ISOLATED test project, after the
-- migrations and supabase/seed.sql. Everything runs in one transaction and is rolled back: nothing is kept.
-- Users are impersonated with real JWT claims and the "authenticated" / "anon" roles, so RLS applies.
-- On the first failing check the script stops with an error that starts with "FAILED".

begin;

-- Fixture people
--   coordinator  00000001-0000-4000-8000-000000000001 (Maya)
--   technician 1 00000001-0000-4000-8000-000000000002 (Omar): jobs 1 (completed), 2 (assigned), 7 (in progress)
--   technician 2 00000001-0000-4000-8000-000000000003 (Hadi): jobs 5, 9
--   former tech  00000001-0000-4000-8000-000000000004 (Rami, inactive)

do $$
begin
  if (select count(*) from public.maintenance_jobs) <> 9 or (select count(*) from public.profiles) <> 4 then
    raise exception 'FAILED setup: run supabase/seed.sql on a freshly reset test project first.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Technician 1: what they can see
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000001-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;

do $$
begin
  if (select count(*) from public.maintenance_jobs) <> 3 then raise exception 'FAILED 1.1: technician 1 should see exactly their 3 jobs'; end if;
  if exists (select 1 from public.maintenance_jobs where technician_id <> '00000001-0000-4000-8000-000000000002') then raise exception 'FAILED 1.2: technician sees another technician''s job'; end if;
  if (select count(*) from public.maintenance_plans) <> 0 then raise exception 'FAILED 1.3: technician must not see plans'; end if;
  if (select count(*) from public.solar_systems) <> 2 then raise exception 'FAILED 1.4: technician should see only systems 1 and 2'; end if;
  if (select count(*) from public.sites) <> 2 then raise exception 'FAILED 1.5: technician should see only sites 1 and 2'; end if;
  if (select count(*) from public.customers) <> 1 then raise exception 'FAILED 1.6: technician should see only Cedar Ridge'; end if;
  if (select count(*) from public.components) <> 5 then raise exception 'FAILED 1.7: technician should see only components of systems 1 and 2'; end if;
  if (select count(*) from public.profiles) <> 1 then raise exception 'FAILED 1.8: technician should see only their own profile'; end if;
  if (select count(*) from public.service_reports) <> 1 then raise exception 'FAILED 1.9: technician should see the report of their completed job'; end if;
  if (select count(*) from public.maintenance_job_events) <> 0 or (select count(*) from public.scheduler_runs) <> 0 then raise exception 'FAILED 1.10: audit and run logs are coordinator-only'; end if;
  if (select count(*) from public.checklist_templates) <> 1 then raise exception 'FAILED 1.11: signed-in users read the checklist template'; end if;
end;
$$;

-- Technician 1: what they cannot do
do $$
declare
  v_rows integer;
begin
  begin
    insert into public.customers (display_name) values ('Not allowed');
    raise exception 'FAILED 2.1: technician inserted a customer';
  exception when insufficient_privilege then null;
  end;

  begin
    update public.maintenance_jobs set scheduled_date = scheduled_date + 1 where id = '00000007-0000-4000-8000-000000000002';
    raise exception 'FAILED 2.2: technician rescheduled their own job';
  exception when sqlstate 'PT403' then null;
  end;

  update public.maintenance_jobs set status = 'in_progress' where id = '00000007-0000-4000-8000-000000000005';
  get diagnostics v_rows = row_count;
  if v_rows <> 0 then raise exception 'FAILED 2.3: technician changed another technician''s job'; end if;

  begin
    update public.maintenance_jobs set status = 'completed', completed_at = now() where id = '00000007-0000-4000-8000-000000000007';
    raise exception 'FAILED 2.4: job completed without complete_job()';
  exception when sqlstate 'PT409' then null;
  end;

  begin
    insert into public.inspections (job_id, checklist_version, answers, acknowledged_by, acknowledged, submitted_by, idempotency_key)
    values ('00000007-0000-4000-8000-000000000007', 1, '{}', 'Someone', true, '00000001-0000-4000-8000-000000000002', gen_random_uuid());
    raise exception 'FAILED 2.5: inspection inserted directly';
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- Technician 1: starts their assigned job
do $$
declare
  v_job public.maintenance_jobs;
begin
  update public.maintenance_jobs set status = 'in_progress' where id = '00000007-0000-4000-8000-000000000002' returning * into v_job;
  if v_job.status <> 'in_progress' or v_job.version <> 2 then raise exception 'FAILED 3.1: technician could not start their assigned job (or version did not bump)'; end if;
end;
$$;

-- Technician 1: completes job 7 once; a retry with the same key returns the same report
do $$
declare
  v_first public.service_reports;
  v_retry public.service_reports;
begin
  select * into v_first from public.complete_job(
    '00000007-0000-4000-8000-000000000007', 1, '{"safety_isolation": true}', 'Test visit', '{}',
    'Site Manager (demo)', '0000eeee-0000-4000-8000-000000000001', '{"demo": true}'
  );
  if v_first.id is null then raise exception 'FAILED 4.1: complete_job returned no report'; end if;

  select * into v_retry from public.complete_job(
    '00000007-0000-4000-8000-000000000007', 1, '{"safety_isolation": true}', 'Test visit', '{}',
    'Site Manager (demo)', '0000eeee-0000-4000-8000-000000000001', '{"demo": true}'
  );
  if v_retry.id <> v_first.id then raise exception 'FAILED 4.2: retry with the same key created a second report'; end if;

  begin
    perform public.complete_job(
      '00000007-0000-4000-8000-000000000007', 1, '{}', null, '{}', 'Someone else', '0000eeee-0000-4000-8000-000000000002', '{"demo": true}'
    );
    raise exception 'FAILED 4.3: second completion with a new key was accepted';
  exception when sqlstate 'PT409' then null;
  end;

  if (select status from public.maintenance_jobs where id = '00000007-0000-4000-8000-000000000007') <> 'completed' then
    raise exception 'FAILED 4.4: job is not completed after complete_job';
  end if;

  begin
    perform public.complete_job(
      '00000007-0000-4000-8000-000000000005', 1, '{}', null, '{}', 'Someone', gen_random_uuid(), '{"demo": true}'
    );
    raise exception 'FAILED 4.5: technician completed another technician''s job';
  exception when sqlstate 'PT404' then null;
  end;
end;
$$;

-- ---------------------------------------------------------------------------
-- Technician 2 cannot read technician 1's report
-- ---------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '{"sub":"00000001-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;

do $$
begin
  if (select count(*) from public.service_reports) <> 0 then raise exception 'FAILED 5.1: technician 2 sees technician 1''s reports'; end if;
  if (select count(*) from public.maintenance_jobs) <> 2 then raise exception 'FAILED 5.2: technician 2 should see exactly their 2 jobs'; end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Coordinator
-- ---------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '{"sub":"00000001-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  v_rows integer;
  v_job public.maintenance_jobs;
begin
  if (select count(*) from public.maintenance_jobs) <> 9 or (select count(*) from public.maintenance_plans) <> 5 then
    raise exception 'FAILED 6.1: coordinator should see all jobs and plans';
  end if;
  if (select count(*) from public.profiles) <> 4 then raise exception 'FAILED 6.2: coordinator should see all profiles'; end if;

  begin
    update public.maintenance_jobs set status = 'in_progress', technician_id = '00000001-0000-4000-8000-000000000002' where id = '00000007-0000-4000-8000-000000000003';
    raise exception 'FAILED 6.3: illegal jump scheduled -> in_progress accepted';
  exception when sqlstate 'PT409' then null;
  end;

  begin
    update public.maintenance_jobs set last_change_reason = 'Edit history' where id = '00000007-0000-4000-8000-000000000001';
    raise exception 'FAILED 6.4: completed job changed';
  exception when sqlstate 'PT409' then null;
  end;

  delete from public.maintenance_jobs where id = '00000007-0000-4000-8000-000000000003';
  get diagnostics v_rows = row_count;
  if v_rows <> 0 then raise exception 'FAILED 6.5: coordinator deleted a job'; end if;

  begin
    update public.maintenance_jobs set status = 'assigned', technician_id = '00000001-0000-4000-8000-000000000004' where id = '00000007-0000-4000-8000-000000000003';
    raise exception 'FAILED 6.6: inactive technician assigned';
  exception when sqlstate 'PT400' then null;
  end;

  begin
    update public.maintenance_jobs set status = 'assigned', technician_id = '00000001-0000-4000-8000-000000000001' where id = '00000007-0000-4000-8000-000000000003';
    raise exception 'FAILED 6.7: coordinator assigned as technician';
  exception when sqlstate 'PT400' then null;
  end;

  update public.maintenance_jobs set status = 'assigned', technician_id = '00000001-0000-4000-8000-000000000003', last_change_reason = null
    where id = '00000007-0000-4000-8000-000000000003' returning * into v_job;
  if v_job.status <> 'assigned' or v_job.version <> 2 then raise exception 'FAILED 6.8: valid assignment rejected or version not bumped'; end if;

  update public.maintenance_jobs set status = 'cancelled', technician_id = null, last_change_reason = 'Customer away'
    where id = '00000007-0000-4000-8000-000000000003' returning * into v_job;
  update public.maintenance_jobs set status = 'scheduled', last_change_reason = 'Customer back'
    where id = '00000007-0000-4000-8000-000000000003' returning * into v_job;
  if v_job.status <> 'scheduled' then raise exception 'FAILED 6.9: cancel then reactivate failed'; end if;

  begin
    insert into public.maintenance_jobs (plan_id, system_id, scheduled_date)
    values ('00000006-0000-4000-8000-000000000001', '00000004-0000-4000-8000-000000000001', '2026-11-30');
    raise exception 'FAILED 6.10: duplicate (plan, date) accepted';
  exception when unique_violation then null;
  end;

  begin
    insert into public.maintenance_jobs (plan_id, system_id, scheduled_date)
    values ('00000006-0000-4000-8000-000000000001', '00000004-0000-4000-8000-000000000003', '2027-01-31');
    raise exception 'FAILED 6.11: job on a system that is not its plan''s system accepted';
  exception when foreign_key_violation then null;
  end;

  begin
    insert into public.maintenance_jobs (plan_id, system_id, scheduled_date, status, technician_id)
    values ('00000006-0000-4000-8000-000000000001', '00000004-0000-4000-8000-000000000001', '2027-01-31', 'assigned', '00000001-0000-4000-8000-000000000002');
    raise exception 'FAILED 6.12: app user inserted a job that is not "scheduled"';
  exception when sqlstate 'PT400' then null;
  end;

  begin
    insert into public.components (system_id, type, manufacturer, model, serial_number, installed_on)
    values ('00000004-0000-4000-8000-000000000001', 'battery', 'VoltCore', 'VC-10', '  vc10-0001 ', '2026-01-01');
    raise exception 'FAILED 6.13: duplicate serial (different case and spaces) accepted';
  exception when unique_violation then null;
  end;

  begin
    insert into public.components (system_id, type, manufacturer, model, serial_number, installed_on, warranty_expires_on)
    values ('00000004-0000-4000-8000-000000000001', 'battery', 'VoltCore', 'VC-10', 'NEW-0001', '2026-01-01', '2025-01-01');
    raise exception 'FAILED 6.14: warranty before install accepted';
  exception when check_violation then null;
  end;

  begin
    insert into public.solar_systems (site_id, label, capacity_kw, installed_on) values ('00000003-0000-4000-8000-000000000001', 'Bad', -1, '2026-01-01');
    raise exception 'FAILED 6.15: negative capacity accepted';
  exception when check_violation then null;
  end;

  begin
    insert into public.maintenance_plans (system_id, interval_months, anchor_date) values ('00000004-0000-4000-8000-000000000008', 0, '2026-01-01');
    raise exception 'FAILED 6.16: zero interval accepted';
  exception when check_violation then null;
  end;

  if (select status from public.components where id = '00000005-0000-4000-8000-000000000010') <> 'replaced'
     or (select replaced_component_id from public.components where id = '00000005-0000-4000-8000-000000000011') <> '00000005-0000-4000-8000-000000000010' then
    raise exception 'FAILED 6.17: replacement history not kept';
  end if;

  begin
    insert into public.components (system_id, type, manufacturer, model, serial_number, installed_on, replaced_component_id)
    values ('00000004-0000-4000-8000-000000000005', 'inverter', 'Helion Power', 'HP-30K', 'HP30K-AGAIN', '2026-01-01', '00000005-0000-4000-8000-000000000010');
    raise exception 'FAILED 6.18: an already-replaced component was replaced again';
  exception when sqlstate 'PT409' or unique_violation then null;
  end;

  begin
    perform public.complete_job('00000007-0000-4000-8000-000000000005', 1, '{}', null, '{}', 'Someone', gen_random_uuid(), '{"demo": true}');
    raise exception 'FAILED 6.19: coordinator completed a job';
  exception when sqlstate 'PT403' then null;
  end;

  update public.service_reports set report_snapshot = '{}' where id = '00000009-0000-4000-8000-000000000001';
  get diagnostics v_rows = row_count;
  if v_rows <> 0 then raise exception 'FAILED 6.20: coordinator edited a report'; end if;

  update public.profiles set role = 'coordinator' where id = '00000001-0000-4000-8000-000000000002';
  get diagnostics v_rows = row_count;
  if v_rows <> 0 then raise exception 'FAILED 6.21: a role was changed from the app'; end if;

  update public.maintenance_plans set interval_months = 2 where id = '00000006-0000-4000-8000-000000000002';
  if (select revision from public.maintenance_plans where id = '00000006-0000-4000-8000-000000000002') <> 2 then
    raise exception 'FAILED 6.22: plan revision did not bump on a schedule change';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Anonymous: no access at all
-- ---------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

do $$
begin
  begin
    perform count(*) from public.customers;
    raise exception 'FAILED 7.1: anonymous user read customers';
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- ---------------------------------------------------------------------------
-- As the database owner: permanent records and audit trail
-- ---------------------------------------------------------------------------
reset role;

do $$
begin
  begin
    update public.service_reports set report_snapshot = '{}' where id = '00000009-0000-4000-8000-000000000001';
    raise exception 'FAILED 8.1: report changed even by the owner';
  exception when sqlstate 'PT409' then null;
  end;

  if not exists (
    select 1 from public.maintenance_job_events
    where job_id = '00000007-0000-4000-8000-000000000002' and event = 'started' and actor_id = '00000001-0000-4000-8000-000000000002'
  ) then
    raise exception 'FAILED 8.2: start of job 2 was not audited with its actor';
  end if;

  if not exists (select 1 from public.maintenance_job_events where job_id = '00000007-0000-4000-8000-000000000003' and event = 'reactivated' and reason = 'Customer back') then
    raise exception 'FAILED 8.3: reactivation was not audited with its reason';
  end if;
end;
$$;

rollback;

select 'ALL CHECKS PASSED (every change was rolled back)' as result;
