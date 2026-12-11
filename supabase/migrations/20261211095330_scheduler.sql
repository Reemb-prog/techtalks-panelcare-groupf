-- PC-S2-05 transactional 90-day maintenance scheduler.
-- Recurrence policy D05 (docs/CONTRACTS.md): occurrence k = anchor + k * interval months, always from the ORIGINAL
-- anchor, day clamped to the month's last day (Postgres date + interval does exactly this), window [today, today + 90).
-- Mirrors src/lib/adapters/maintenance/recurrence.ts; src/__tests__/scheduler/scheduler.sql checks both give the same golden dates.

-- Occurrences of a plan inside [p_from, p_to), ascending.
create or replace function private.plan_occurrences(p_anchor date, p_interval integer, p_from date, p_to date)
returns setof date
language sql immutable set search_path = ''
as $$
  select o.d
  from (
    select (p_anchor + make_interval(months => k * p_interval))::date as d
    from generate_series(
      greatest(0, ((extract(year from p_from)::int * 12 + extract(month from p_from)::int)
                 - (extract(year from p_anchor)::int * 12 + extract(month from p_anchor)::int)) / p_interval - 1),
      greatest(0, ((extract(year from p_to)::int * 12 + extract(month from p_to)::int)
                 - (extract(year from p_anchor)::int * 12 + extract(month from p_anchor)::int)) / p_interval + 1)
    ) as k
  ) o
  where o.d >= p_from and o.d < p_to
  order by o.d
$$;

create or replace function private.is_plan_occurrence(p_anchor date, p_interval integer, p_date date)
returns boolean
language sql immutable set search_path = ''
as $$
  select exists (select 1 from private.plan_occurrences(p_anchor, p_interval, p_date, p_date + 1))
$$;

-- The date a job was first created for (its occurrence), even after a coordinator rescheduled it.
create or replace function private.job_original_date(p_job_id uuid)
returns date
language sql stable set search_path = ''
as $$
  select e.to_date from public.maintenance_job_events e
  where e.job_id = p_job_id and e.event = 'created'
  order by e.id
  limit 1
$$;

revoke all on function private.plan_occurrences(date, integer, date, date) from public, anon, authenticated;
revoke all on function private.is_plan_occurrence(date, integer, date) from public, anon, authenticated;
revoke all on function private.job_original_date(uuid) from public, anon, authenticated;

-- One whole generation run in ONE transaction. Returns GenerationRunResult (src/types/maintenance.ts) as camelCase JSON.
--   Coordinator (manual): POST /api/maintenance/generate. Business date is always today in Asia/Beirut.
--   Service role (cron, GET /api/cron/maintenance) or the database owner: may pass p_business_date (catch-up, tests).
create or replace function public.generate_maintenance_jobs(p_plan_id uuid default null, p_business_date date default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim_role text := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '');
  v_is_system boolean;
  v_today date;
  v_end date;
  v_plan public.maintenance_plans;
  v_date date;
  v_job record;
  v_rows integer;
  v_inserted integer := 0;
  v_skipped integer := 0;
  v_cancelled integer := 0;
  v_conflicts jsonb := '[]'::jsonb;
  v_run public.scheduler_runs;
begin
  if v_claim_role = 'service_role' or (v_claim_role = '' and (select auth.uid()) is null) then
    v_is_system := true;
  elsif private.is_coordinator() then
    v_is_system := false;
  else
    raise exception 'Only coordinators can generate visits.' using errcode = 'PT403';
  end if;

  if p_business_date is not null and not v_is_system then
    raise exception 'The business date is set by the server.' using errcode = 'PT403';
  end if;
  v_today := coalesce(p_business_date, (now() at time zone 'Asia/Beirut')::date);
  v_end := v_today + 90;

  if p_plan_id is not null and not exists (select 1 from public.maintenance_plans p where p.id = p_plan_id) then
    raise exception 'Maintenance plan not found.' using errcode = 'PT404';
  end if;

  -- Runs never interleave: a second, concurrent run waits here and then sees the first run's rows.
  perform pg_advisory_xact_lock(hashtext('panelcare.generate_maintenance_jobs'));

  for v_plan in
    select * from public.maintenance_plans p
    where p.status = 'active' and (p_plan_id is null or p.id = p_plan_id)
    order by p.id
    for update
  loop
    -- 1. Every occurrence in the window gets exactly one visit.
    for v_date in select o from private.plan_occurrences(v_plan.anchor_date, v_plan.interval_months, v_today, v_end) as o loop
      -- A visit the scheduler cancelled earlier becomes valid again (plan edit reverted).
      update public.maintenance_jobs j
        set status = 'scheduled', last_change_reason = format('Scheduler: visit valid again (revision %s)', v_plan.revision)
        where j.plan_id = v_plan.id and j.scheduled_date = v_date and j.status = 'cancelled'
          and j.technician_id is null and j.completed_at is null and j.last_change_reason like 'Scheduler:%';
      get diagnostics v_rows = row_count;
      if v_rows > 0 then
        v_inserted := v_inserted + 1;
        continue;
      end if;

      -- Already covered: a row on that date (any status), or a visit created for it and later rescheduled.
      if exists (
        select 1 from public.maintenance_jobs j
        where j.plan_id = v_plan.id and (j.scheduled_date = v_date or private.job_original_date(j.id) = v_date)
      ) then
        v_skipped := v_skipped + 1;
        continue;
      end if;

      insert into public.maintenance_jobs (plan_id, system_id, scheduled_date)
      values (v_plan.id, v_plan.system_id, v_date)
      on conflict (plan_id, scheduled_date) do nothing;
      get diagnostics v_rows = row_count;
      if v_rows > 0 then v_inserted := v_inserted + 1; else v_skipped := v_skipped + 1; end if;
    end loop;

    -- 2. Open visits in the window that the (edited) plan no longer produces.
    for v_job in
      select j.id, j.status, j.scheduled_date
      from public.maintenance_jobs j
      where j.plan_id = v_plan.id and j.scheduled_date >= v_today and j.scheduled_date < v_end
        and j.status in ('scheduled', 'assigned', 'in_progress')
        and not private.is_plan_occurrence(v_plan.anchor_date, v_plan.interval_months, j.scheduled_date)
        and not private.is_plan_occurrence(v_plan.anchor_date, v_plan.interval_months, coalesce(private.job_original_date(j.id), j.scheduled_date))
      order by j.scheduled_date
      for update of j
    loop
      if v_job.status = 'scheduled' then
        update public.maintenance_jobs
          set status = 'cancelled', last_change_reason = format('Scheduler: plan schedule changed (revision %s)', v_plan.revision)
          where id = v_job.id;
        v_cancelled := v_cancelled + 1;
      else
        v_conflicts := v_conflicts || jsonb_build_object(
          'jobId', v_job.id,
          'planId', v_plan.id,
          'scheduledDate', to_char(v_job.scheduled_date, 'YYYY-MM-DD'),
          'reason', v_job.status::text || '_job_no_longer_valid'
        );
      end if;
    end loop;
  end loop;

  insert into public.scheduler_runs (run_trigger, requested_by, plan_id, business_date, window_end, inserted, skipped, cancelled, failed, conflicts, finished_at)
  values (
    case when v_is_system then 'cron' else 'manual' end,
    case when v_is_system then null else (select auth.uid()) end,
    p_plan_id, v_today, v_end, v_inserted, v_skipped, v_cancelled, 0, v_conflicts, clock_timestamp()
  )
  returning * into v_run;

  return jsonb_build_object(
    'runId', v_run.id,
    'businessDate', to_char(v_run.business_date, 'YYYY-MM-DD'),
    'windowEnd', to_char(v_run.window_end, 'YYYY-MM-DD'),
    'inserted', v_run.inserted,
    'skipped', v_run.skipped,
    'cancelled', v_run.cancelled,
    'conflicts', v_run.conflicts,
    'failed', v_run.failed,
    'ranAt', to_char(v_run.started_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
end;
$$;

revoke all on function public.generate_maintenance_jobs(uuid, date) from public, anon;
grant execute on function public.generate_maintenance_jobs(uuid, date) to authenticated, service_role;
