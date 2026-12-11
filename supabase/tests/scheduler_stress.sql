-- PC-S3-06 scheduler stress test. Run on the ISOLATED test project only (never the demo database), after all
-- migrations and supabase/seed.sql. The whole script is ONE statement that always ends by raising an exception,
-- so every change is undone even when it is run outside a transaction (SQL editor, MCP, psql autocommit).
--   Success: the error text starts with "STRESS PASSED (rolled back)" and carries the timings as JSON.
--   Failure: the error text starts with "FAILED".
-- Runs as the database owner (a system run) with a pinned business date, like src/__tests__/scheduler/scheduler.sql.

do $$
declare
  n_plans constant integer := 2000;             -- size of the synthetic fleet
  d constant date := date '2026-12-11';         -- pinned business date
  v_customer uuid;
  v_t timestamptz;
  r jsonb;
  res jsonb := jsonb_build_object('plans', n_plans, 'business_date', d);
  v_count integer;
  v_expected integer;
  v_completed_before text;
  v_completed_after text;
  v_rows_before integer;
  v_id uuid;
  i integer;
begin
  if (select count(*) from public.maintenance_plans) <> 5 then
    raise exception 'FAILED setup: expected the 5 seeded plans; run supabase/seed.sql on a freshly reset test project first.';
  end if;

  -- ---------------------------------------------------------------------------------------------
  -- Setup: one synthetic customer, 40 sites, n_plans systems with one plan each.
  -- Intervals 1/2/3/6/12 months; every 7th anchor is a month end (29th-31st) to exercise D05 clamping.
  -- ---------------------------------------------------------------------------------------------
  insert into public.customers (display_name) values ('STRESS synthetic customer') returning id into v_customer;
  insert into public.sites (customer_id, label, address_line1, city, country)
    select v_customer, 'STRESS site ' || s, s || ' Test Street', 'Beirut', 'LB' from generate_series(1, 40) s;
  create temp table stress_systems on commit drop as
    select gen_random_uuid() as id, (select id from public.sites where customer_id = v_customer order by label limit 1 offset (g % 40)) as site_id, g
    from generate_series(1, n_plans) g;
  insert into public.solar_systems (id, site_id, label, capacity_kw, installed_on)
    select id, site_id, 'STRESS system ' || g, 5 + (g % 40), date '2024-01-01' from stress_systems;
  insert into public.maintenance_plans (system_id, interval_months, anchor_date)
    select id,
      (array[1, 2, 3, 6, 12])[1 + (g % 5)],
      case when g % 7 = 0 then (date '2026-01-29' + make_interval(months => g % 12, days => g % 3))::date
           else date '2026-01-01' + (g * 13) % 700 end
    from stress_systems;
  create temp table stress_plans on commit drop as
    select p.* from public.maintenance_plans p join stress_systems s on s.id = p.system_id;

  select sum((select count(*) from private.plan_occurrences(p.anchor_date, p.interval_months, d, d + 90)))::int
    into v_expected from public.maintenance_plans p where p.status = 'active';

  -- ---------------------------------------------------------------------------------------------
  -- S1. First run over every plan.
  -- ---------------------------------------------------------------------------------------------
  v_t := clock_timestamp();
  r := public.generate_maintenance_jobs(null, d);
  res := res || jsonb_build_object('s1_first_run_ms', round(extract(epoch from clock_timestamp() - v_t) * 1000),
    's1_inserted', r -> 'inserted', 's1_expected_occurrences', v_expected);
  select count(*) into v_count from public.maintenance_jobs j
    where j.status <> 'cancelled' and j.scheduled_date >= d and j.scheduled_date < d + 90;
  if v_count < v_expected then raise exception 'FAILED S1 % visits in the window, expected at least %', v_count, v_expected; end if;

  -- Every stress occurrence has exactly one visit, and no visit exists that the plan does not produce.
  select count(*) into v_count from stress_plans p, private.plan_occurrences(p.anchor_date, p.interval_months, d, d + 90) o
    where not exists (select 1 from public.maintenance_jobs j where j.plan_id = p.id and j.scheduled_date = o and j.status <> 'cancelled');
  if v_count <> 0 then raise exception 'FAILED S1.1 % occurrences without a visit', v_count; end if;
  select count(*) into v_count from public.maintenance_jobs j join stress_plans p on p.id = j.plan_id
    where j.scheduled_date not in (select o from private.plan_occurrences(p.anchor_date, p.interval_months, d, d + 90) o);
  if v_count <> 0 then raise exception 'FAILED S1.2 % visits on dates the plan does not produce', v_count; end if;

  -- ---------------------------------------------------------------------------------------------
  -- S2. Repeat run: nothing new, nothing cancelled.
  -- ---------------------------------------------------------------------------------------------
  select count(*) into v_rows_before from public.maintenance_jobs;
  v_t := clock_timestamp();
  r := public.generate_maintenance_jobs(null, d);
  res := res || jsonb_build_object('s2_repeat_run_ms', round(extract(epoch from clock_timestamp() - v_t) * 1000),
    's2_inserted', r -> 'inserted', 's2_skipped', r -> 'skipped');
  if (r ->> 'inserted')::int <> 0 or (r ->> 'cancelled')::int <> 0 or (select count(*) from public.maintenance_jobs) <> v_rows_before then
    raise exception 'FAILED S2 repeat run changed visits: %', r;
  end if;

  -- ---------------------------------------------------------------------------------------------
  -- S3. Real-life state: 150 completed, 150 assigned, 100 in progress. Then edit 600 plans and pause 100.
  -- ---------------------------------------------------------------------------------------------
  i := 0;
  for v_id in
    select distinct on (j.plan_id) j.id from public.maintenance_jobs j join stress_plans p on p.id = j.plan_id
    order by j.plan_id, j.scheduled_date limit 400
  loop
    i := i + 1;
    update public.maintenance_jobs set status = 'assigned',
      technician_id = case when i % 2 = 0 then '00000001-0000-4000-8000-000000000002'::uuid else '00000001-0000-4000-8000-000000000003'::uuid end
      where id = v_id;
    if i > 150 and i <= 250 then
      update public.maintenance_jobs set status = 'in_progress' where id = v_id;
    elsif i > 250 then
      update public.maintenance_jobs set status = 'in_progress' where id = v_id;
      perform set_config('panelcare.completing_job', v_id::text, true);
      update public.maintenance_jobs set status = 'completed', completed_at = now() where id = v_id;
      perform set_config('panelcare.completing_job', '', true);
    end if;
  end loop;
  create temp table stress_kept on commit drop as
    select j.id, j.status from public.maintenance_jobs j join stress_plans p on p.id = j.plan_id where j.status in ('assigned', 'in_progress');
  select md5(string_agg(j::text, '|' order by j.id)), count(*) into v_completed_before, v_count
    from public.maintenance_jobs j where j.status = 'completed';
  if v_count < 150 then raise exception 'FAILED S3 setup: only % completed visits', v_count; end if;

  -- Edit 600 plans (new interval, which changes their dates) and pause 100 others.
  update public.maintenance_plans p set interval_months = case when p.interval_months = 1 then 2 else 1 end
    where p.id in (select id from stress_plans order by id limit 600);
  update public.maintenance_plans p set status = 'paused'
    where p.id in (select id from stress_plans order by id offset 600 limit 100);

  v_t := clock_timestamp();
  r := public.generate_maintenance_jobs(null, d);
  res := res || jsonb_build_object('s3_after_edits_ms', round(extract(epoch from clock_timestamp() - v_t) * 1000),
    's3_inserted', r -> 'inserted', 's3_cancelled', r -> 'cancelled', 's3_conflicts', jsonb_array_length(r -> 'conflicts'));

  select md5(string_agg(j::text, '|' order by j.id)) into v_completed_after from public.maintenance_jobs j where j.status = 'completed';
  if v_completed_after is distinct from v_completed_before then raise exception 'FAILED S3.1 completed history changed'; end if;

  -- Edited active plans: every new occurrence is covered, and no SCHEDULED visit sits on an old date.
  select count(*) into v_count from public.maintenance_plans p, private.plan_occurrences(p.anchor_date, p.interval_months, d, d + 90) o
    where p.id in (select id from stress_plans) and p.status = 'active'
      and not exists (select 1 from public.maintenance_jobs j where j.plan_id = p.id and j.scheduled_date = o and j.status <> 'cancelled');
  if v_count <> 0 then raise exception 'FAILED S3.2 % new occurrences without a visit', v_count; end if;
  select count(*) into v_count from public.maintenance_jobs j join public.maintenance_plans p on p.id = j.plan_id
    where p.id in (select id from stress_plans) and p.status = 'active' and j.status = 'scheduled'
      and j.scheduled_date not in (select o from private.plan_occurrences(p.anchor_date, p.interval_months, d, d + 90) o);
  if v_count <> 0 then raise exception 'FAILED S3.3 % scheduled visits left on dates the edited plan no longer produces', v_count; end if;
  -- Assigned and in-progress visits on old dates were kept and reported, never cancelled.
  select count(*) into v_count from stress_kept k join public.maintenance_jobs j on j.id = k.id where j.status <> k.status;
  if v_count <> 0 then raise exception 'FAILED S3.4 % assigned or in-progress visits were changed', v_count; end if;
  -- Paused plans were not touched.
  if exists (select 1 from public.maintenance_jobs j
             where j.plan_id in (select id from stress_plans order by id offset 600 limit 100) and j.status = 'cancelled') then
    raise exception 'FAILED S3.5 a paused plan lost visits';
  end if;

  -- ---------------------------------------------------------------------------------------------
  -- S4. Revert the edits: cancelled visits come back instead of being duplicated.
  -- ---------------------------------------------------------------------------------------------
  select count(*) into v_rows_before from public.maintenance_jobs;
  update public.maintenance_plans p set interval_months = s.interval_months
    from stress_plans s where s.id = p.id and p.id in (select id from stress_plans order by id limit 600);
  v_t := clock_timestamp();
  r := public.generate_maintenance_jobs(null, d);
  res := res || jsonb_build_object('s4_revert_ms', round(extract(epoch from clock_timestamp() - v_t) * 1000),
    's4_inserted', r -> 'inserted', 's4_cancelled', r -> 'cancelled', 's4_new_rows', (select count(*) from public.maintenance_jobs) - v_rows_before);
  if (select count(*) from (select plan_id, scheduled_date from public.maintenance_jobs group by 1, 2 having count(*) > 1) x) <> 0 then
    raise exception 'FAILED S4.1 duplicate visit for a plan and date';
  end if;
  select md5(string_agg(j::text, '|' order by j.id)) into v_completed_after from public.maintenance_jobs j where j.status = 'completed';
  if v_completed_after is distinct from v_completed_before then raise exception 'FAILED S4.2 completed history changed'; end if;
  -- Reverted plans: every original occurrence is covered again.
  select count(*) into v_count from stress_plans p, private.plan_occurrences(p.anchor_date, p.interval_months, d, d + 90) o
    where p.id in (select id from stress_plans order by id limit 600)
      and not exists (select 1 from public.maintenance_jobs j where j.plan_id = p.id and j.scheduled_date = o and j.status <> 'cancelled');
  if v_count <> 0 then raise exception 'FAILED S4.3 % occurrences not restored after revert', v_count; end if;

  -- ---------------------------------------------------------------------------------------------
  -- S5. One plan on its own (the coordinator's "generate for this plan") stays fast at this size.
  -- ---------------------------------------------------------------------------------------------
  v_t := clock_timestamp();
  r := public.generate_maintenance_jobs((select id from stress_plans order by id offset 1500 limit 1), d);
  res := res || jsonb_build_object('s5_single_plan_ms', round(extract(epoch from clock_timestamp() - v_t) * 1000));

  res := res || jsonb_build_object(
    'total_visits', (select count(*) from public.maintenance_jobs),
    'job_events', (select count(*) from public.maintenance_job_events),
    'scheduler_runs_logged', (select count(*) from public.scheduler_runs));
  raise exception 'STRESS PASSED (rolled back): %', res;
end;
$$;
