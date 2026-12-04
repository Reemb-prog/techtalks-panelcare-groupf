-- PC-S2-01 isolated reset: empties all business data so seed.sql can be run again.
-- ONLY for the isolated test project. NEVER run it on the demo/production database (docs/HOSTING_COSTS.md).
-- Keeps: schema, Auth users, profiles and checklist templates.
--
-- To run: replace NOT-CONFIRMED on the next line with exactly: I am on the PanelCare test project

begin;

select set_config('panelcare.confirm_reset', 'NOT-CONFIRMED', true);

do $$
begin
  if current_setting('panelcare.confirm_reset') <> 'I am on the PanelCare test project' then
    raise exception 'Reset refused. Confirm you are on the isolated test project (see the comment at the top).';
  end if;
end;
$$;

-- TRUNCATE skips the row-level "cannot delete" guards on purpose; that is why it is confirmation-gated.
truncate table
  public.service_reports,
  public.inspection_photos,
  public.inspections,
  public.maintenance_job_events,
  public.scheduler_runs,
  public.maintenance_jobs,
  public.maintenance_plans,
  public.components,
  public.solar_systems,
  public.sites,
  public.customers
restart identity;

commit;

select 'Business data cleared. Run supabase/seed.sql next.' as result;
