-- PC-S2-01 synthetic seed for an ISOLATED test project. Never run it on the demo/production database.
-- Same people, records and UUIDs as the S1 fixtures (src/lib/fixtures/data.ts). Everything is invented:
-- example.com emails, placeholder phone numbers, fictional manufacturers.
--
-- Demo password: the committed value on the next line is a PUBLIC, throwaway password for synthetic accounts,
-- by lead decision (Reem, 2026-12-15). It is used for all demo accounts. For any internet-facing demo, replace it
-- in the SQL editor before running (docs/deployment/vercel-demo.md), or change the accounts' passwords afterwards.
-- Safe to run twice: existing rows are kept.

begin;

select set_config('panelcare.demo_password', 'password1234', true);

do $$
begin
  if current_setting('panelcare.demo_password') = 'CHANGE-ME' or char_length(current_setting('panelcare.demo_password')) < 12 then
    raise exception 'Set a demo password of at least 12 characters in place of CHANGE-ME before running the seed.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Demo accounts (Supabase Auth). The on_auth_user_created trigger creates each profile from app_metadata.
-- ---------------------------------------------------------------------------

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, reauthentication_token, phone_change, phone_change_token
)
select
  '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
  extensions.crypt(current_setting('panelcare.demo_password'), extensions.gen_salt('bf')), now(),
  jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'role', u.role),
  jsonb_build_object('display_name', u.display_name), now(), now(),
  '', '', '', '', '', '', '', ''
from (values
  ('00000001-0000-4000-8000-000000000001'::uuid, 'maya.coordinator@example.com', 'coordinator', 'Maya Khoury'),
  ('00000001-0000-4000-8000-000000000002'::uuid, 'omar.technician@example.com', 'technician', 'Omar Saleh'),
  ('00000001-0000-4000-8000-000000000003'::uuid, 'hadi.technician@example.com', 'technician', 'Hadi Nasr'),
  ('00000001-0000-4000-8000-000000000004'::uuid, 'rami.former@example.com', 'technician', 'Rami Aoun')
) as u (id, email, role, display_name)
on conflict (id) do nothing;

insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select u.id::text, u.id, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), 'email', now(), now(), now()
from auth.users u
where u.id in (
  '00000001-0000-4000-8000-000000000001', '00000001-0000-4000-8000-000000000002',
  '00000001-0000-4000-8000-000000000003', '00000001-0000-4000-8000-000000000004'
)
on conflict (provider_id, provider) do nothing;

-- Rami is a former technician: kept for history, cannot be assigned.
update public.profiles set active = false where id = '00000001-0000-4000-8000-000000000004';

-- ---------------------------------------------------------------------------
-- Registry
-- ---------------------------------------------------------------------------

insert into public.customers (id, display_name, contact_email, contact_phone, created_at, updated_at) values
  ('00000002-0000-4000-8000-000000000001', 'Cedar Ridge Apartments', 'facilities@cedar-ridge.example.com', '+961 00 000 101', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000002-0000-4000-8000-000000000002', 'Byblos Family Farm', 'owner@byblos-farm.example.com', '+961 00 000 102', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000002-0000-4000-8000-000000000003', 'Harbor View Clinic', 'admin@harbor-clinic.example.com', null, '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000002-0000-4000-8000-000000000004', 'Olive Grove School', null, '+961 00 000 104', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000002-0000-4000-8000-000000000005', 'Summit Bakery', 'hello@summit-bakery.example.com', null, '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z')
on conflict (id) do nothing;

insert into public.sites (id, customer_id, label, address_line1, city, country, created_at, updated_at) values
  ('00000003-0000-4000-8000-000000000001', '00000002-0000-4000-8000-000000000001', 'Building A roof', '12 Example Street', 'Beirut', 'LB', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000003-0000-4000-8000-000000000002', '00000002-0000-4000-8000-000000000001', 'Building B roof', '14 Example Street', 'Beirut', 'LB', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000003-0000-4000-8000-000000000003', '00000002-0000-4000-8000-000000000002', 'Barn roof', 'Farm Road 3', 'Byblos', 'LB', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000003-0000-4000-8000-000000000004', '00000002-0000-4000-8000-000000000002', 'Pump house', 'Farm Road 3', 'Byblos', 'LB', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000003-0000-4000-8000-000000000005', '00000002-0000-4000-8000-000000000003', 'Main clinic roof', '8 Harbor Lane', 'Batroun', 'LB', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000003-0000-4000-8000-000000000006', '00000002-0000-4000-8000-000000000004', 'Gymnasium roof', '1 School Avenue', 'Zahle', 'LB', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000003-0000-4000-8000-000000000007', '00000002-0000-4000-8000-000000000004', 'Classroom block', '1 School Avenue', 'Zahle', 'LB', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z')
on conflict (id) do nothing;

insert into public.solar_systems (id, site_id, label, capacity_kw, installed_on, created_at, updated_at) values
  ('00000004-0000-4000-8000-000000000001', '00000003-0000-4000-8000-000000000001', 'Rooftop array A', 25.5, '2023-04-12', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000004-0000-4000-8000-000000000002', '00000003-0000-4000-8000-000000000002', 'Rooftop array B', 18, '2023-05-03', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000004-0000-4000-8000-000000000003', '00000003-0000-4000-8000-000000000003', 'Barn array', 12.6, '2022-09-20', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000004-0000-4000-8000-000000000004', '00000003-0000-4000-8000-000000000004', 'Pump system', 5.4, '2024-02-14', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000004-0000-4000-8000-000000000005', '00000003-0000-4000-8000-000000000005', 'Clinic main array', 30, '2021-11-08', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000004-0000-4000-8000-000000000006', '00000003-0000-4000-8000-000000000005', 'Clinic backup storage', 8, '2024-06-01', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000004-0000-4000-8000-000000000007', '00000003-0000-4000-8000-000000000006', 'Gym array', 40.32, '2023-08-21', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000004-0000-4000-8000-000000000008', '00000003-0000-4000-8000-000000000007', 'Classroom array', 15, '2025-03-10', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z')
on conflict (id) do nothing;

-- Component 10 is inserted active and then replaced by component 11 (the replacement trigger marks it "replaced").
insert into public.components (id, system_id, type, manufacturer, model, serial_number, installed_on, warranty_expires_on, created_at, updated_at) values
  ('00000005-0000-4000-8000-000000000001', '00000004-0000-4000-8000-000000000001', 'inverter', 'Helion Power', 'HP-20K', 'HP20K-0001', '2023-04-12', '2033-04-12', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000005-0000-4000-8000-000000000002', '00000004-0000-4000-8000-000000000001', 'panel', 'Lumen Cells', 'LC-450 x56', 'LC450-A-0001', '2023-04-12', '2048-04-12', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000005-0000-4000-8000-000000000003', '00000004-0000-4000-8000-000000000001', 'battery', 'VoltCore', 'VC-10', 'VC10-0001', '2023-04-12', '2026-12-31', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000005-0000-4000-8000-000000000004', '00000004-0000-4000-8000-000000000002', 'inverter', 'Helion Power', 'HP-15K', 'HP15K-0002', '2023-05-03', '2033-05-03', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000005-0000-4000-8000-000000000005', '00000004-0000-4000-8000-000000000002', 'panel', 'Lumen Cells', 'LC-450 x40', 'LC450-B-0002', '2023-05-03', '2048-05-03', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000005-0000-4000-8000-000000000006', '00000004-0000-4000-8000-000000000003', 'inverter', 'Helion Power', 'HP-10K', 'HP10K-0003', '2022-09-20', '2027-01-15', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000005-0000-4000-8000-000000000007', '00000004-0000-4000-8000-000000000003', 'panel', 'Lumen Cells', 'LC-420 x30', 'LC420-C-0003', '2022-09-20', '2047-09-20', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000005-0000-4000-8000-000000000008', '00000004-0000-4000-8000-000000000004', 'inverter', 'Helion Power', 'HP-5K', 'HP5K-0004', '2024-02-14', '2034-02-14', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000005-0000-4000-8000-000000000009', '00000004-0000-4000-8000-000000000004', 'battery', 'VoltCore', 'VC-5', 'VC5-0004', '2024-02-14', '2029-02-14', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000005-0000-4000-8000-000000000010', '00000004-0000-4000-8000-000000000005', 'inverter', 'Helion Power', 'HP-25K', 'HP25K-0005', '2021-11-08', '2031-11-08', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000005-0000-4000-8000-000000000012', '00000004-0000-4000-8000-000000000005', 'panel', 'Lumen Cells', 'LC-450 x66', 'LC450-D-0005', '2021-11-08', '2046-11-08', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000005-0000-4000-8000-000000000013', '00000004-0000-4000-8000-000000000006', 'battery', 'VoltCore', 'VC-10', 'VC10-0006', '2024-06-01', '2034-06-01', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000005-0000-4000-8000-000000000014', '00000004-0000-4000-8000-000000000006', 'other', 'Helion Power', 'HG-1 monitoring gateway', 'HG1-0006', '2024-06-01', null, '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000005-0000-4000-8000-000000000015', '00000004-0000-4000-8000-000000000007', 'inverter', 'Helion Power', 'HP-40K', 'HP40K-0007', '2023-08-21', '2027-02-10', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000005-0000-4000-8000-000000000016', '00000004-0000-4000-8000-000000000007', 'panel', 'Lumen Cells', 'LC-480 x84', 'LC480-E-0007', '2023-08-21', '2048-08-21', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000005-0000-4000-8000-000000000017', '00000004-0000-4000-8000-000000000008', 'inverter', 'Helion Power', 'HP-15K', 'HP15K-0008', '2025-03-10', '2035-03-10', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000005-0000-4000-8000-000000000018', '00000004-0000-4000-8000-000000000008', 'panel', 'Lumen Cells', 'LC-450 x33', 'LC450-F-0008', '2025-03-10', '2050-03-10', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z')
on conflict (id) do nothing;

insert into public.components (id, system_id, type, manufacturer, model, serial_number, installed_on, warranty_expires_on, replaced_component_id, created_at, updated_at) values
  ('00000005-0000-4000-8000-000000000011', '00000004-0000-4000-8000-000000000005', 'inverter', 'Helion Power', 'HP-30K', 'HP30K-0011', '2025-06-15', '2035-06-15', '00000005-0000-4000-8000-000000000010', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Maintenance plans and visits (seeded jobs sit on real plan occurrences)
-- ---------------------------------------------------------------------------

insert into public.maintenance_plans (id, system_id, interval_months, anchor_date, status, created_at, updated_at) values
  ('00000006-0000-4000-8000-000000000001', '00000004-0000-4000-8000-000000000001', 1, '2026-01-31', 'active', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000006-0000-4000-8000-000000000002', '00000004-0000-4000-8000-000000000003', 3, '2026-03-15', 'active', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000006-0000-4000-8000-000000000003', '00000004-0000-4000-8000-000000000005', 6, '2026-06-01', 'paused', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000006-0000-4000-8000-000000000004', '00000004-0000-4000-8000-000000000007', 12, '2025-11-25', 'active', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000006-0000-4000-8000-000000000005', '00000004-0000-4000-8000-000000000002', 1, '2026-02-20', 'active', '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z')
on conflict (id) do nothing;

insert into public.maintenance_jobs (id, plan_id, system_id, scheduled_date, technician_id, status, last_change_reason, completed_at, created_at, updated_at) values
  ('00000007-0000-4000-8000-000000000001', '00000006-0000-4000-8000-000000000001', '00000004-0000-4000-8000-000000000001', '2026-10-31', '00000001-0000-4000-8000-000000000002', 'completed', null, '2026-10-31T11:45:00Z', '2026-01-05T09:00:00Z', '2026-10-31T11:45:00Z'),
  ('00000007-0000-4000-8000-000000000002', '00000006-0000-4000-8000-000000000001', '00000004-0000-4000-8000-000000000001', '2026-11-30', '00000001-0000-4000-8000-000000000002', 'assigned', null, null, '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000007-0000-4000-8000-000000000003', '00000006-0000-4000-8000-000000000001', '00000004-0000-4000-8000-000000000001', '2026-12-31', null, 'scheduled', null, null, '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000007-0000-4000-8000-000000000004', '00000006-0000-4000-8000-000000000002', '00000004-0000-4000-8000-000000000003', '2026-09-15', null, 'cancelled', 'Customer asked to skip this visit', null, '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000007-0000-4000-8000-000000000005', '00000006-0000-4000-8000-000000000002', '00000004-0000-4000-8000-000000000003', '2026-12-15', '00000001-0000-4000-8000-000000000003', 'assigned', null, null, '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000007-0000-4000-8000-000000000006', '00000006-0000-4000-8000-000000000004', '00000004-0000-4000-8000-000000000007', '2026-11-25', null, 'scheduled', null, null, '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000007-0000-4000-8000-000000000007', '00000006-0000-4000-8000-000000000005', '00000004-0000-4000-8000-000000000002', '2026-11-20', '00000001-0000-4000-8000-000000000002', 'in_progress', null, null, '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000007-0000-4000-8000-000000000008', '00000006-0000-4000-8000-000000000005', '00000004-0000-4000-8000-000000000002', '2026-12-20', null, 'scheduled', null, null, '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z'),
  ('00000007-0000-4000-8000-000000000009', '00000006-0000-4000-8000-000000000005', '00000004-0000-4000-8000-000000000002', '2026-10-20', '00000001-0000-4000-8000-000000000003', 'assigned', null, null, '2026-01-05T09:00:00Z', '2026-01-05T09:00:00Z')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Checklist template v1 (placeholder content until PC-S1-04's map is final) and one completed visit
-- ---------------------------------------------------------------------------

insert into public.checklist_templates (version, title, items) values (1, 'Routine solar maintenance visit', '[
  {"id": "safety_isolation", "label": "AC and DC isolators tested and locked out before work", "kind": "boolean", "required": true},
  {"id": "panel_condition", "label": "Panel surface condition", "kind": "choice", "required": true, "options": ["good", "minor soiling", "damage found"]},
  {"id": "mounting_secure", "label": "Mounting and fixings secure", "kind": "boolean", "required": true},
  {"id": "inverter_no_faults", "label": "Inverter shows no active faults", "kind": "boolean", "required": true},
  {"id": "dc_voltage", "label": "String DC voltage", "kind": "number", "unit": "V", "min": 0, "max": 1500, "required": true},
  {"id": "ac_output", "label": "AC output at time of visit", "kind": "number", "unit": "kW", "min": 0, "max": 1000, "required": true},
  {"id": "battery_soc", "label": "Battery state of charge", "kind": "number", "unit": "%", "min": 0, "max": 100, "required": false, "helpText": "Only if the system has a battery."},
  {"id": "cleaning_done", "label": "Panel cleaning performed", "kind": "choice", "required": true, "options": ["none", "partial", "full"]},
  {"id": "observations", "label": "Other observations", "kind": "text", "required": false}
]'::jsonb)
on conflict (version) do nothing;

insert into public.inspections (id, job_id, checklist_version, answers, notes, acknowledged_by, acknowledged, acknowledged_at, submitted_by, submitted_at, idempotency_key) values (
  '00000008-0000-4000-8000-000000000001', '00000007-0000-4000-8000-000000000001', 1,
  '{"safety_isolation": true, "panel_condition": "minor soiling", "mounting_secure": true, "inverter_no_faults": true, "dc_voltage": 612.4, "ac_output": 17.8, "battery_soc": 84, "cleaning_done": "full"}'::jsonb,
  'Light dust on the north rows, cleaned.', 'Facilities Manager (demo)', true, '2026-10-31T11:40:00Z',
  '00000001-0000-4000-8000-000000000002', '2026-10-31T11:45:00Z', '0000000b-0000-4000-8000-000000000001'
)
on conflict (id) do nothing;

insert into public.service_reports (id, job_id, inspection_id, report_snapshot, generated_at) values (
  '00000009-0000-4000-8000-000000000001', '00000007-0000-4000-8000-000000000001', '00000008-0000-4000-8000-000000000001',
  '{
    "customer": {"id": "00000002-0000-4000-8000-000000000001", "displayName": "Cedar Ridge Apartments"},
    "site": {"id": "00000003-0000-4000-8000-000000000001", "label": "Building A roof", "address": "12 Example Street, Beirut, LB"},
    "system": {"id": "00000004-0000-4000-8000-000000000001", "label": "Rooftop array A", "capacityKw": 25.5},
    "components": [
      {"id": "00000005-0000-4000-8000-000000000001", "type": "inverter", "manufacturer": "Helion Power", "model": "HP-20K", "serialNumber": "HP20K-0001"},
      {"id": "00000005-0000-4000-8000-000000000002", "type": "panel", "manufacturer": "Lumen Cells", "model": "LC-450 x56", "serialNumber": "LC450-A-0001"},
      {"id": "00000005-0000-4000-8000-000000000003", "type": "battery", "manufacturer": "VoltCore", "model": "VC-10", "serialNumber": "VC10-0001"}
    ],
    "job": {"id": "00000007-0000-4000-8000-000000000001", "scheduledDate": "2026-10-31", "completedAt": "2026-10-31T11:45:00.000Z", "technicianId": "00000001-0000-4000-8000-000000000002", "technicianName": "Omar Saleh"},
    "checklist": {"version": 1, "title": "Routine solar maintenance visit", "lines": [
      {"itemId": "safety_isolation", "label": "AC and DC isolators tested and locked out before work", "kind": "boolean", "unit": null, "value": true},
      {"itemId": "panel_condition", "label": "Panel surface condition", "kind": "choice", "unit": null, "value": "minor soiling"},
      {"itemId": "mounting_secure", "label": "Mounting and fixings secure", "kind": "boolean", "unit": null, "value": true},
      {"itemId": "inverter_no_faults", "label": "Inverter shows no active faults", "kind": "boolean", "unit": null, "value": true},
      {"itemId": "dc_voltage", "label": "String DC voltage", "kind": "number", "unit": "V", "value": 612.4},
      {"itemId": "ac_output", "label": "AC output at time of visit", "kind": "number", "unit": "kW", "value": 17.8},
      {"itemId": "battery_soc", "label": "Battery state of charge", "kind": "number", "unit": "%", "value": 84},
      {"itemId": "cleaning_done", "label": "Panel cleaning performed", "kind": "choice", "unit": null, "value": "full"},
      {"itemId": "observations", "label": "Other observations", "kind": "text", "unit": null, "value": null}
    ]},
    "notes": "Light dust on the north rows, cleaned.",
    "photos": [],
    "confirmation": {"typedName": "Facilities Manager (demo)", "acknowledged": true, "confirmedAt": "2026-10-31T11:40:00.000Z"}
  }'::jsonb,
  '2026-10-31T11:45:00Z'
)
on conflict (id) do nothing;

commit;

select 'Seed complete' as result,
  (select count(*) from public.profiles) as profiles,
  (select count(*) from public.customers) as customers,
  (select count(*) from public.components) as components,
  (select count(*) from public.maintenance_jobs) as jobs;
