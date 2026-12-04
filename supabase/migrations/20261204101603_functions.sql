-- PC-S2-01 database functions.
--   public.complete_job: the only way to complete a visit (PC-S2-07 calls it via supabase.rpc('complete_job', ...)).
--   private.assign_role: admin-only role assignment for Supabase Auth users (run in the SQL editor).

-- Completes the caller's in-progress visit in ONE transaction: inspection + photo links + job status + report.
-- Idempotent: the same p_idempotency_key on an already completed visit returns the same report.
-- The API validates answers against the checklist template (validateAnswersAgainstTemplate) and builds the
-- ReportSnapshot before calling; the database re-checks ownership, status, photos and the template version.
create or replace function public.complete_job(
  p_job_id uuid,
  p_checklist_version integer,
  p_answers jsonb,
  p_notes text,
  p_photo_ids uuid[],
  p_typed_name text,
  p_idempotency_key uuid,
  p_report_snapshot jsonb
)
returns public.service_reports
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.maintenance_jobs;
  v_previous public.inspections;
  v_report public.service_reports;
  v_inspection_id uuid;
  v_photo_ids uuid[] := coalesce(p_photo_ids, '{}');
begin
  if not private.is_technician() then
    raise exception 'Only the assigned technician can complete a visit.' using errcode = 'PT403';
  end if;

  select * into v_job from public.maintenance_jobs where id = p_job_id for update;
  if not found or v_job.technician_id is distinct from (select auth.uid()) then
    raise exception 'Job not found.' using errcode = 'PT404';
  end if;

  if v_job.status = 'completed' then
    select * into v_previous from public.inspections where job_id = p_job_id;
    if v_previous.idempotency_key = p_idempotency_key then
      select * into v_report from public.service_reports where job_id = p_job_id;
      return v_report;
    end if;
    raise exception 'This job is already completed.' using errcode = 'PT409';
  end if;
  if v_job.status <> 'in_progress' then
    raise exception 'Cannot complete a job that is %.', replace(v_job.status::text, '_', ' ') using errcode = 'PT409';
  end if;

  if not exists (select 1 from public.checklist_templates t where t.version = p_checklist_version)
     or p_checklist_version <> (select max(t.version) from public.checklist_templates t) then
    raise exception 'The checklist was updated. Reload the job and try again.' using errcode = 'PT409';
  end if;
  if cardinality(v_photo_ids) > 10
     or (select count(distinct p.id) from public.inspection_photos p where p.id = any (v_photo_ids) and p.job_id = p_job_id and p.inspection_id is null)
        <> (select count(distinct x) from unnest(v_photo_ids) as x) then
    raise exception 'Some photos could not be found.' using errcode = 'PT400';
  end if;
  if p_report_snapshot is null or jsonb_typeof(p_report_snapshot) <> 'object' then
    raise exception 'The report snapshot is missing.' using errcode = 'PT400';
  end if;

  insert into public.inspections (job_id, checklist_version, answers, notes, acknowledged_by, acknowledged, submitted_by, idempotency_key)
  values (p_job_id, p_checklist_version, p_answers, nullif(btrim(p_notes), ''), btrim(p_typed_name), true, (select auth.uid()), p_idempotency_key)
  returning id into v_inspection_id;

  update public.inspection_photos set inspection_id = v_inspection_id where id = any (v_photo_ids);

  -- Tells the job guard trigger that this completion comes from complete_job(), for this job only.
  perform set_config('panelcare.completing_job', p_job_id::text, true);
  update public.maintenance_jobs set status = 'completed', completed_at = now() where id = p_job_id;
  perform set_config('panelcare.completing_job', '', true);

  insert into public.service_reports (job_id, inspection_id, report_snapshot)
  values (p_job_id, v_inspection_id, p_report_snapshot)
  returning * into v_report;
  return v_report;
end;
$$;

revoke all on function public.complete_job(uuid, integer, jsonb, text, uuid[], text, uuid, jsonb) from public, anon;
grant execute on function public.complete_job(uuid, integer, jsonb, text, uuid[], text, uuid, jsonb) to authenticated;

-- Admin only (SQL editor / service role). Gives an existing Supabase Auth user a role and profile.
--   select private.assign_role('someone@example.com', 'technician', 'Display Name');
-- Pass active => false to deactivate. The role is also stored in app_metadata (not user-editable).
create or replace function private.assign_role(p_email text, p_role public.user_role, p_display_name text, p_active boolean default true)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_profile public.profiles;
begin
  select u.id into v_user_id from auth.users u where lower(u.email) = lower(btrim(p_email));
  if v_user_id is null then
    raise exception 'No Supabase Auth user with email %. Create the user first (Authentication > Users).', p_email using errcode = 'PT404';
  end if;
  update auth.users
    set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('role', p_role::text)
    where id = v_user_id;
  insert into public.profiles (id, display_name, email, role, active)
  values (v_user_id, btrim(p_display_name), lower(btrim(p_email)), p_role, p_active)
  on conflict (id) do update
    set display_name = excluded.display_name, role = excluded.role, active = excluded.active
  returning * into v_profile;
  return v_profile;
end;
$$;

-- Functions are executable by PUBLIC by default: this one must never be callable from the app.
revoke all on function private.assign_role(text, public.user_role, text, boolean) from public, anon, authenticated;
