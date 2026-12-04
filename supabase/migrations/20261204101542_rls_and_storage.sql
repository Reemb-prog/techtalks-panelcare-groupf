-- PC-S2-01 row level security and storage policies (single workspace, two roles).
-- Coordinator: reads everything; writes registry, plans and jobs. Technician: own jobs and what they need for them.
-- Anonymous: nothing. No table allows DELETE from the app: cancel, pause or retire instead.
-- Policies call private.* helpers wrapped in (select ...) so Postgres evaluates them once per query.

grant usage on schema private to authenticated;
revoke all on schema private from anon;
revoke execute on all functions in schema private from anon, public;
grant execute on all functions in schema private to authenticated;

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

alter table public.profiles enable row level security;
alter table public.customers enable row level security;
alter table public.sites enable row level security;
alter table public.solar_systems enable row level security;
alter table public.components enable row level security;
alter table public.maintenance_plans enable row level security;
alter table public.maintenance_jobs enable row level security;
alter table public.maintenance_job_events enable row level security;
alter table public.checklist_templates enable row level security;
alter table public.inspections enable row level security;
alter table public.inspection_photos enable row level security;
alter table public.service_reports enable row level security;
alter table public.scheduler_runs enable row level security;

-- Profiles: everyone reads their own; coordinators read all (assignment picker). Roles change only through
-- private.assign_role (admin), never from the app.
create policy "profiles: read own or as coordinator" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select private.is_coordinator()));

-- Registry: coordinators read and write; technicians read only what their non-cancelled jobs touch.
create policy "customers: coordinator or assigned technician reads" on public.customers
  for select to authenticated
  using ((select private.is_coordinator()) or private.technician_has_customer(id));
create policy "customers: coordinator inserts" on public.customers
  for insert to authenticated with check ((select private.is_coordinator()));
create policy "customers: coordinator updates" on public.customers
  for update to authenticated using ((select private.is_coordinator())) with check ((select private.is_coordinator()));

create policy "sites: coordinator or assigned technician reads" on public.sites
  for select to authenticated
  using ((select private.is_coordinator()) or private.technician_has_site(id));
create policy "sites: coordinator inserts" on public.sites
  for insert to authenticated with check ((select private.is_coordinator()));
create policy "sites: coordinator updates" on public.sites
  for update to authenticated using ((select private.is_coordinator())) with check ((select private.is_coordinator()));

create policy "solar_systems: coordinator or assigned technician reads" on public.solar_systems
  for select to authenticated
  using ((select private.is_coordinator()) or private.technician_has_system(id));
create policy "solar_systems: coordinator inserts" on public.solar_systems
  for insert to authenticated with check ((select private.is_coordinator()));
create policy "solar_systems: coordinator updates" on public.solar_systems
  for update to authenticated using ((select private.is_coordinator())) with check ((select private.is_coordinator()));

create policy "components: coordinator or assigned technician reads" on public.components
  for select to authenticated
  using ((select private.is_coordinator()) or private.technician_has_system(system_id));
create policy "components: coordinator inserts" on public.components
  for insert to authenticated with check ((select private.is_coordinator()));
create policy "components: coordinator updates" on public.components
  for update to authenticated using ((select private.is_coordinator())) with check ((select private.is_coordinator()));

-- Plans: coordinators only.
create policy "maintenance_plans: coordinator reads" on public.maintenance_plans
  for select to authenticated using ((select private.is_coordinator()));
create policy "maintenance_plans: coordinator inserts" on public.maintenance_plans
  for insert to authenticated with check ((select private.is_coordinator()));
create policy "maintenance_plans: coordinator updates" on public.maintenance_plans
  for update to authenticated using ((select private.is_coordinator())) with check ((select private.is_coordinator()));

-- Jobs: coordinators all; technicians their own. The guard trigger limits technicians to "start".
create policy "maintenance_jobs: coordinator or own technician reads" on public.maintenance_jobs
  for select to authenticated
  using ((select private.is_coordinator()) or ((select private.is_technician()) and technician_id = (select auth.uid())));
create policy "maintenance_jobs: coordinator inserts" on public.maintenance_jobs
  for insert to authenticated with check ((select private.is_coordinator()));
create policy "maintenance_jobs: coordinator updates" on public.maintenance_jobs
  for update to authenticated using ((select private.is_coordinator())) with check ((select private.is_coordinator()));
create policy "maintenance_jobs: technician updates own" on public.maintenance_jobs
  for update to authenticated
  using ((select private.is_technician()) and technician_id = (select auth.uid()))
  with check ((select private.is_technician()) and technician_id = (select auth.uid()));

create policy "maintenance_job_events: coordinator reads" on public.maintenance_job_events
  for select to authenticated using ((select private.is_coordinator()));

-- Checklist templates: any signed-in profile reads.
create policy "checklist_templates: signed-in profiles read" on public.checklist_templates
  for select to authenticated using ((select private.app_role()) is not null);

-- Inspections and reports: written only by public.complete_job(); read by coordinators and the job's technician.
create policy "inspections: coordinator or own technician reads" on public.inspections
  for select to authenticated using ((select private.is_coordinator()) or private.technician_has_job(job_id));
create policy "service_reports: coordinator or own technician reads" on public.service_reports
  for select to authenticated using ((select private.is_coordinator()) or private.technician_has_job(job_id));

-- Photos: the job's technician registers them on an open job; coordinators and that technician read.
create policy "inspection_photos: coordinator or own technician reads" on public.inspection_photos
  for select to authenticated using ((select private.is_coordinator()) or private.technician_has_job(job_id));
create policy "inspection_photos: technician registers on own open job" on public.inspection_photos
  for insert to authenticated
  with check (uploaded_by = (select auth.uid()) and private.can_upload_photo(job_id));

create policy "scheduler_runs: coordinator reads" on public.scheduler_runs
  for select to authenticated using ((select private.is_coordinator()));

-- ---------------------------------------------------------------------------
-- Storage: private bucket for inspection evidence. Object names: "<job id>/<photo id>.<ext>".
-- D07 (retention/consent) is still open: no real customer photos until Reem decides.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('inspection-photos', 'inspection-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "inspection-photos: technician uploads to own open job" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'inspection-photos' and private.can_upload_photo(private.object_job_id(name)));

create policy "inspection-photos: coordinator or own technician reads" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'inspection-photos'
    and ((select private.is_coordinator()) or private.technician_has_job(private.object_job_id(name)))
  );
