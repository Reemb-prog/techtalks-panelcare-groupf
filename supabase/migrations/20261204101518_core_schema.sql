-- PC-S2-01 core schema: enums, tables, constraints, helper functions and triggers.
-- Frozen list and naming: docs/data/schema-freeze.md. Changes need a CR in docs/DECISIONS.md.
-- Wire format is camelCase JSON (docs/CONTRACTS.md); columns are snake_case.
--
-- Custom SQLSTATE codes raised here (API handlers map them, see schema-freeze.md):
--   PT400 validation -> 400, PT403 forbidden -> 403, PT404 not found -> 404, PT409 conflict -> 409.

create extension if not exists pgcrypto with schema extensions;

-- Helper functions live here: not exposed through the Data API.
create schema if not exists private;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------

create type public.user_role as enum ('coordinator', 'technician');
create type public.component_type as enum ('inverter', 'battery', 'panel', 'other');
create type public.component_status as enum ('active', 'replaced', 'retired');
create type public.plan_status as enum ('active', 'paused');
create type public.job_status as enum ('scheduled', 'assigned', 'in_progress', 'completed', 'cancelled');

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 120),
  email text not null check (char_length(email) <= 254),
  role public.user_role not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index profiles_email_key on public.profiles (lower(email));

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 120),
  contact_email text check (contact_email is null or (char_length(contact_email) <= 254 and contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  contact_phone text check (contact_phone is null or contact_phone ~ '^\+?[0-9 ()-]{6,20}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.sites (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete restrict,
  label text not null check (char_length(btrim(label)) between 1 and 120),
  address_line1 text not null check (char_length(btrim(address_line1)) between 1 and 200),
  address_line2 text check (address_line2 is null or char_length(address_line2) <= 200),
  city text not null check (char_length(btrim(city)) between 1 and 100),
  region text check (region is null or char_length(region) <= 100),
  postal_code text check (postal_code is null or char_length(postal_code) <= 20),
  country text not null check (country ~ '^[A-Z]{2}$'),
  notes text check (notes is null or char_length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index sites_customer_id_idx on public.sites (customer_id);

create table public.solar_systems (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete restrict,
  label text not null check (char_length(btrim(label)) between 1 and 120),
  capacity_kw numeric(9, 3) not null check (capacity_kw > 0 and capacity_kw <= 100000),
  installed_on date not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index solar_systems_site_id_idx on public.solar_systems (site_id);

create table public.components (
  id uuid primary key default gen_random_uuid(),
  system_id uuid not null references public.solar_systems (id) on delete restrict,
  type public.component_type not null,
  manufacturer text not null check (char_length(btrim(manufacturer)) between 1 and 100),
  model text not null check (char_length(btrim(model)) between 1 and 100),
  serial_number text not null check (char_length(btrim(serial_number)) between 1 and 100),
  installed_on date not null,
  warranty_expires_on date,
  status public.component_status not null default 'active',
  -- On the NEW row: the component it replaced. A component can be replaced only once.
  replaced_component_id uuid unique references public.components (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint components_warranty_after_install check (warranty_expires_on is null or warranty_expires_on >= installed_on),
  constraint components_not_self_replacement check (replaced_component_id is null or replaced_component_id <> id)
);
create unique index components_serial_number_key on public.components (lower(btrim(serial_number)));
create index components_system_id_idx on public.components (system_id);

create table public.maintenance_plans (
  id uuid primary key default gen_random_uuid(),
  system_id uuid not null references public.solar_systems (id) on delete restrict,
  interval_months integer not null check (interval_months between 1 and 60),
  anchor_date date not null,
  timezone text not null default 'Asia/Beirut' check (timezone in ('Asia/Beirut')),
  status public.plan_status not null default 'active',
  -- revision: bumps when interval_months or anchor_date change. version: bumps on every change (optimistic concurrency).
  revision integer not null default 1 check (revision >= 1),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint maintenance_plans_id_system_key unique (id, system_id)
);
create index maintenance_plans_system_id_idx on public.maintenance_plans (system_id);

create table public.maintenance_jobs (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null,
  system_id uuid not null,
  scheduled_date date not null,
  technician_id uuid references public.profiles (id) on delete restrict,
  status public.job_status not null default 'scheduled',
  version integer not null default 1 check (version >= 1),
  last_change_reason text check (last_change_reason is null or char_length(last_change_reason) <= 500),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- system_id always equals the plan's system.
  constraint maintenance_jobs_plan_fk foreign key (plan_id, system_id) references public.maintenance_plans (id, system_id) on delete restrict,
  -- One visit per plan per date, whatever its status (contract).
  constraint maintenance_jobs_plan_date_key unique (plan_id, scheduled_date),
  constraint maintenance_jobs_assignment_matches_status check (
    (status in ('scheduled', 'cancelled') and technician_id is null)
    or (status in ('assigned', 'in_progress', 'completed') and technician_id is not null)
  ),
  constraint maintenance_jobs_completed_at_matches_status check ((status = 'completed') = (completed_at is not null))
);
create index maintenance_jobs_technician_id_idx on public.maintenance_jobs (technician_id);
create index maintenance_jobs_scheduled_date_idx on public.maintenance_jobs (scheduled_date);
create index maintenance_jobs_system_id_idx on public.maintenance_jobs (system_id);

-- Mutation audit for jobs, written only by trigger.
create table public.maintenance_job_events (
  id bigint generated always as identity primary key,
  job_id uuid not null references public.maintenance_jobs (id) on delete restrict,
  actor_id uuid, -- auth.uid() of the caller; null for system work (seed, scheduler)
  event text not null check (event in ('created', 'assigned', 'unassigned', 'rescheduled', 'started', 'completed', 'cancelled', 'reactivated', 'updated')),
  from_status public.job_status,
  to_status public.job_status not null,
  from_date date,
  to_date date not null,
  technician_id uuid,
  reason text,
  created_at timestamptz not null default now()
);
create index maintenance_job_events_job_id_idx on public.maintenance_job_events (job_id);

-- Versioned checklist templates (content: PC-S1-04; shape: ChecklistTemplate in src/types/inspections.ts).
create table public.checklist_templates (
  version integer primary key check (version >= 1),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  created_at timestamptz not null default now()
);

create table public.inspections (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null unique references public.maintenance_jobs (id) on delete restrict,
  checklist_version integer not null references public.checklist_templates (version) on delete restrict,
  answers jsonb not null check (jsonb_typeof(answers) = 'object'),
  notes text check (notes is null or char_length(notes) <= 2000),
  -- Customer confirmation (D06): typed name + acknowledgment + server time. Not a legal signature.
  acknowledged_by text not null check (char_length(btrim(acknowledged_by)) between 2 and 120),
  acknowledged boolean not null check (acknowledged),
  acknowledged_at timestamptz not null default now(),
  submitted_by uuid not null references public.profiles (id) on delete restrict,
  submitted_at timestamptz not null default now(),
  idempotency_key uuid not null unique
);

-- Photo metadata. The image itself lives in the private storage bucket "inspection-photos" at storage_path.
create table public.inspection_photos (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.maintenance_jobs (id) on delete restrict,
  inspection_id uuid references public.inspections (id) on delete restrict,
  storage_path text not null unique check (storage_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpeg|png|webp)$'),
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 5242880),
  caption text check (caption is null or char_length(caption) <= 200),
  uploaded_by uuid not null references public.profiles (id) on delete restrict,
  uploaded_at timestamptz not null default now()
);
create index inspection_photos_job_id_idx on public.inspection_photos (job_id);

create table public.service_reports (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null unique references public.maintenance_jobs (id) on delete restrict,
  inspection_id uuid not null unique references public.inspections (id) on delete restrict,
  -- Copied at completion so later registry edits never rewrite history (ReportSnapshot).
  report_snapshot jsonb not null check (jsonb_typeof(report_snapshot) = 'object'),
  generated_at timestamptz not null default now()
);

-- Scheduler run log for PC-S2-05. Counts only, no customer data.
create table public.scheduler_runs (
  id uuid primary key default gen_random_uuid(),
  run_trigger text not null check (run_trigger in ('manual', 'cron')),
  requested_by uuid references public.profiles (id) on delete restrict,
  plan_id uuid references public.maintenance_plans (id) on delete restrict,
  business_date date not null,
  window_end date not null check (window_end > business_date),
  inserted integer not null default 0 check (inserted >= 0),
  skipped integer not null default 0 check (skipped >= 0),
  cancelled integer not null default 0 check (cancelled >= 0),
  failed integer not null default 0 check (failed >= 0),
  conflicts jsonb not null default '[]'::jsonb check (jsonb_typeof(conflicts) = 'array'),
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

-- ---------------------------------------------------------------------------
-- Helper functions (used by triggers and RLS). SECURITY DEFINER so they can read
-- profiles/jobs without recursive RLS; each one only answers about the caller.
-- ---------------------------------------------------------------------------

create or replace function private.app_role()
returns public.user_role
language sql stable security definer set search_path = ''
as $$
  select p.role from public.profiles p where p.id = (select auth.uid()) and p.active
$$;

create or replace function private.is_coordinator()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(private.app_role() = 'coordinator'::public.user_role, false)
$$;

create or replace function private.is_technician()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(private.app_role() = 'technician'::public.user_role, false)
$$;

create or replace function private.technician_has_job(p_job_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_technician() and exists (
    select 1 from public.maintenance_jobs j where j.id = p_job_id and j.technician_id = (select auth.uid())
  )
$$;

-- Systems, sites and customers are visible to a technician only through a non-cancelled job assigned to them.
create or replace function private.technician_has_system(p_system_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_technician() and exists (
    select 1 from public.maintenance_jobs j
    where j.system_id = p_system_id and j.technician_id = (select auth.uid()) and j.status <> 'cancelled'
  )
$$;

create or replace function private.technician_has_site(p_site_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_technician() and exists (
    select 1 from public.maintenance_jobs j join public.solar_systems s on s.id = j.system_id
    where s.site_id = p_site_id and j.technician_id = (select auth.uid()) and j.status <> 'cancelled'
  )
$$;

create or replace function private.technician_has_customer(p_customer_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_technician() and exists (
    select 1 from public.maintenance_jobs j
    join public.solar_systems s on s.id = j.system_id
    join public.sites si on si.id = s.site_id
    where si.customer_id = p_customer_id and j.technician_id = (select auth.uid()) and j.status <> 'cancelled'
  )
$$;

-- A technician may add photos only to their own assigned or in-progress job.
create or replace function private.can_upload_photo(p_job_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_technician() and exists (
    select 1 from public.maintenance_jobs j
    where j.id = p_job_id and j.technician_id = (select auth.uid()) and j.status in ('assigned', 'in_progress')
  )
$$;

-- Storage object names are "<job id>/<photo id>.<ext>"; returns the job id, or null for anything else.
create or replace function private.object_job_id(p_name text)
returns uuid
language sql immutable set search_path = ''
as $$
  select case
    when split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then split_part(p_name, '/', 1)::uuid
  end
$$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

create or replace function private.set_updated_at()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_set_updated_at before update on public.profiles for each row execute function private.set_updated_at();
create trigger customers_set_updated_at before update on public.customers for each row execute function private.set_updated_at();
create trigger sites_set_updated_at before update on public.sites for each row execute function private.set_updated_at();
create trigger solar_systems_set_updated_at before update on public.solar_systems for each row execute function private.set_updated_at();
create trigger components_set_updated_at before update on public.components for each row execute function private.set_updated_at();
create trigger maintenance_plans_set_updated_at before update on public.maintenance_plans for each row execute function private.set_updated_at();
create trigger maintenance_jobs_set_updated_at before update on public.maintenance_jobs for each row execute function private.set_updated_at();

-- Components: replacement keeps history. The replaced row must be active and on the same system; it becomes "replaced".
create or replace function private.handle_component_replacement()
returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_old public.components;
begin
  if new.replaced_component_id is null then
    return new;
  end if;
  select * into v_old from public.components where id = new.replaced_component_id for update;
  if not found or v_old.system_id <> new.system_id then
    raise exception 'Component not found on this system.' using errcode = 'PT400';
  end if;
  if v_old.status <> 'active' then
    raise exception 'Only an active component can be replaced.' using errcode = 'PT409';
  end if;
  update public.components set status = 'replaced' where id = v_old.id;
  return new;
end;
$$;

create trigger components_handle_replacement before insert on public.components
  for each row execute function private.handle_component_replacement();

create or replace function private.guard_component_update()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.system_id <> old.system_id or new.replaced_component_id is distinct from old.replaced_component_id then
    raise exception 'A component cannot move system or change its replacement link.' using errcode = 'PT409';
  end if;
  return new;
end;
$$;

create trigger components_guard_update before update on public.components
  for each row execute function private.guard_component_update();

-- Plans: system is fixed; version always bumps; revision bumps when the schedule changes.
create or replace function private.guard_plan_update()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.system_id <> old.system_id then
    raise exception 'A plan cannot move to another system.' using errcode = 'PT409';
  end if;
  new.version := old.version + 1;
  new.revision := old.revision + case when new.interval_months <> old.interval_months or new.anchor_date <> old.anchor_date then 1 else 0 end;
  return new;
end;
$$;

create trigger maintenance_plans_guard_update before update on public.maintenance_plans
  for each row execute function private.guard_plan_update();

-- Jobs: an assigned technician must be an active technician profile.
create or replace function private.check_job_technician()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.technician_id is not null and new.technician_id is distinct from (case when tg_op = 'UPDATE' then old.technician_id end) then
    if not exists (select 1 from public.profiles p where p.id = new.technician_id and p.role = 'technician' and p.active) then
      raise exception 'Choose an active technician.' using errcode = 'PT400';
    end if;
  end if;
  return new;
end;
$$;

create trigger maintenance_jobs_check_technician before insert or update of technician_id on public.maintenance_jobs
  for each row execute function private.check_job_technician();

-- Jobs: new rows from app users start unassigned. Seed and scheduler (no signed-in user) may insert any valid state.
create or replace function private.guard_job_insert()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if private.app_role() is not null and new.status <> 'scheduled' then
    raise exception 'New visits start as scheduled.' using errcode = 'PT400';
  end if;
  new.version := 1;
  return new;
end;
$$;

create trigger maintenance_jobs_guard_insert before insert on public.maintenance_jobs
  for each row execute function private.guard_job_insert();

-- Jobs: the approved status machine (docs/CONTRACTS.md "Job status machine") enforced in the database.
create or replace function private.guard_job_update()
returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_role public.user_role := private.app_role();
  v_transition text := old.status::text || '>' || new.status::text;
  v_completing boolean := coalesce(current_setting('panelcare.completing_job', true), '') = old.id::text;
begin
  if old.status = 'completed' then
    raise exception 'Completed visits cannot be changed.' using errcode = 'PT409';
  end if;
  if new.plan_id <> old.plan_id or new.system_id <> old.system_id or new.created_at <> old.created_at then
    raise exception 'A visit cannot move to another plan or system.' using errcode = 'PT409';
  end if;

  if new.status <> old.status then
    if v_transition <> all (array[
      'scheduled>assigned', 'assigned>scheduled', 'assigned>in_progress', 'in_progress>completed',
      'scheduled>cancelled', 'assigned>cancelled', 'in_progress>cancelled', 'cancelled>scheduled'
    ]) then
      raise exception 'Cannot change a % visit to %.', replace(old.status::text, '_', ' '), replace(new.status::text, '_', ' ') using errcode = 'PT409';
    end if;
    if new.status = 'completed' and not v_completing then
      raise exception 'Visits are completed only through complete_job().' using errcode = 'PT409';
    end if;
  end if;

  if new.scheduled_date <> old.scheduled_date and old.status not in ('scheduled', 'assigned') then
    raise exception 'Only scheduled or assigned visits can be rescheduled.' using errcode = 'PT409';
  end if;
  if new.technician_id is distinct from old.technician_id and new.status = old.status and old.status <> 'assigned' then
    raise exception 'Only an assigned visit can be reassigned.' using errcode = 'PT409';
  end if;

  -- Technicians: start their own assigned visit, or complete through complete_job(). Nothing else.
  if v_role = 'technician' then
    if not (
      (v_transition = 'assigned>in_progress' and old.technician_id = (select auth.uid()))
      or (v_transition = 'in_progress>completed' and v_completing)
    ) or new.technician_id is distinct from old.technician_id
      or new.scheduled_date <> old.scheduled_date
      or new.last_change_reason is distinct from old.last_change_reason then
      raise exception 'A technician can only start their own assigned visit.' using errcode = 'PT403';
    end if;
  end if;

  new.version := old.version + 1;
  return new;
end;
$$;

create trigger maintenance_jobs_guard_update before update on public.maintenance_jobs
  for each row execute function private.guard_job_update();

create or replace function private.prevent_job_delete()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise exception 'Visits cannot be deleted. Cancel them instead.' using errcode = 'PT409';
end;
$$;

create trigger maintenance_jobs_prevent_delete before delete on public.maintenance_jobs
  for each row execute function private.prevent_job_delete();

-- Jobs: audit every insert and change.
create or replace function private.audit_job_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_event text;
begin
  if tg_op = 'INSERT' then
    v_event := 'created';
  elsif new.status <> old.status then
    v_event := case
      when new.status = 'assigned' then 'assigned'
      when new.status = 'scheduled' and old.status = 'cancelled' then 'reactivated'
      when new.status = 'scheduled' then 'unassigned'
      when new.status = 'in_progress' then 'started'
      when new.status = 'completed' then 'completed'
      when new.status = 'cancelled' then 'cancelled'
    end;
  elsif new.scheduled_date <> old.scheduled_date then
    v_event := 'rescheduled';
  elsif new.technician_id is distinct from old.technician_id then
    v_event := 'assigned';
  else
    v_event := 'updated';
  end if;

  insert into public.maintenance_job_events (job_id, actor_id, event, from_status, to_status, from_date, to_date, technician_id, reason)
  values (
    new.id, (select auth.uid()), v_event,
    case when tg_op = 'UPDATE' then old.status end, new.status,
    case when tg_op = 'UPDATE' then old.scheduled_date end, new.scheduled_date,
    new.technician_id, new.last_change_reason
  );
  return new;
end;
$$;

create trigger maintenance_jobs_audit after insert or update on public.maintenance_jobs
  for each row execute function private.audit_job_change();

-- Inspections, reports and audit rows are permanent records.
create or replace function private.prevent_change()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise exception '% records cannot be changed or deleted.', tg_table_name using errcode = 'PT409';
end;
$$;

create trigger inspections_immutable before update or delete on public.inspections
  for each row execute function private.prevent_change();
create trigger service_reports_immutable before update or delete on public.service_reports
  for each row execute function private.prevent_change();
create trigger maintenance_job_events_immutable before update or delete on public.maintenance_job_events
  for each row execute function private.prevent_change();

-- Photos: at most 10 per job; only the inspection link may be set later (by complete_job).
create or replace function private.guard_photo()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if (select count(*) from public.inspection_photos p where p.job_id = new.job_id) >= 10 then
      raise exception 'A visit can have at most 10 photos.' using errcode = 'PT409';
    end if;
  elsif tg_op = 'UPDATE' then
    if old.inspection_id is not null or new.id <> old.id or new.job_id <> old.job_id or new.storage_path <> old.storage_path
      or new.mime_type <> old.mime_type or new.size_bytes <> old.size_bytes or new.uploaded_by <> old.uploaded_by then
      raise exception 'Photo records cannot be changed after upload.' using errcode = 'PT409';
    end if;
  end if;
  return new;
end;
$$;

create trigger inspection_photos_guard before insert or update on public.inspection_photos
  for each row execute function private.guard_photo();

-- New Supabase Auth users get a profile only when a trusted role is set in app_metadata (not user-editable).
create or replace function private.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_role text := new.raw_app_meta_data ->> 'role';
begin
  if v_role in ('coordinator', 'technician') then
    insert into public.profiles (id, display_name, email, role)
    values (
      new.id,
      coalesce(nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1)),
      new.email,
      v_role::public.user_role
    )
    on conflict (id) do nothing;
  end if;
  return new;
end;
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();
