# Schema freeze (PC-S2-01)

**Status: frozen 2026-12-04** (due D2, published D3). Source of truth: `supabase/migrations/`. Any change to a table, column, type, enum, constraint, policy or function below needs a CR in [DECISIONS.md](../DECISIONS.md) and lead signoff, because PC-S2-02 to PC-S2-07 build against it.

It implements the frozen PC-S1-03 contract ([CONTRACTS.md](../CONTRACTS.md), `src/types/`): JSON stays camelCase, columns are snake_case (`capacityKw` ↔ `capacity_kw`). Handlers map rows to the DTOs in `src/types/`; mock and real adapters keep the same shapes.

## Enums

| Enum | Values |
| --- | --- |
| `user_role` | coordinator, technician |
| `component_type` | inverter, battery, panel, other |
| `component_status` | active, replaced, retired |
| `plan_status` | active, paused |
| `job_status` | scheduled, assigned, in_progress, completed, cancelled |

## Tables

All `id` columns are `uuid` (default `gen_random_uuid()`) unless noted; `created_at` / `updated_at` are `timestamptz` (UTC) and `updated_at` is set by trigger. Service dates are `date`.

| Table | Columns (type, rules) | DTO |
| --- | --- | --- |
| `profiles` | id (= auth.users.id), display_name (1–120), email (unique, case-insensitive), role `user_role`, active bool | `Profile` |
| `customers` | id, display_name (1–120), contact_email (null or email), contact_phone (null or `+?[0-9 ()-]{6,20}`) | `Customer` |
| `sites` | id, customer_id → customers, label (1–120), address_line1 (1–200), address_line2, city (1–100), region, postal_code (≤20), country (`^[A-Z]{2}$`), notes (≤2000) | `Site` |
| `solar_systems` | id, site_id → sites, label (1–120), capacity_kw numeric(9,3) (> 0, ≤ 100000), installed_on, active bool | `SolarSystem` |
| `components` | id, system_id → solar_systems, type `component_type`, manufacturer, model, serial_number (unique on lower(trim)), installed_on, warranty_expires_on (null or ≥ installed_on), status `component_status`, replaced_component_id → components (unique, on the NEW row) | `Component` |
| `maintenance_plans` | id, system_id → solar_systems, interval_months (1–60), anchor_date, timezone (`Asia/Beirut` only), status `plan_status`, revision, version | `MaintenancePlan` |
| `maintenance_jobs` | id, plan_id + system_id → maintenance_plans(id, system_id), scheduled_date, technician_id → profiles, status `job_status`, version, last_change_reason (≤500), completed_at; **UNIQUE(plan_id, scheduled_date)** | `MaintenanceJob` |
| `maintenance_job_events` | id bigint identity, job_id, actor_id (auth.uid or null for system), event, from_status, to_status, from_date, to_date, technician_id, reason, created_at | audit only |
| `checklist_templates` | version int PK, title, items jsonb array (`ChecklistItem[]`) | `ChecklistTemplate` |
| `inspections` | id, job_id (unique), checklist_version → checklist_templates, answers jsonb object, notes (≤2000), acknowledged_by (typed name 2–120), acknowledged (must be true), acknowledged_at, submitted_by → profiles, submitted_at, idempotency_key (unique, never returned) | `Inspection` (`confirmation` = acknowledged_by / acknowledged / acknowledged_at) |
| `inspection_photos` | id, job_id, inspection_id (set at completion), storage_path (`<job id>/<photo id>.<jpeg\|png\|webp>`, never returned), mime_type, size_bytes (1 B–5 MB), caption (≤200), uploaded_by, uploaded_at | `InspectionPhoto` (`url` = short-lived signed URL) |
| `service_reports` | id, job_id (unique), inspection_id (unique), report_snapshot jsonb (`ReportSnapshot`), generated_at | `ServiceReport` (`snapshot` ↔ `report_snapshot`) |
| `scheduler_runs` | id, run_trigger (manual\|cron), requested_by, plan_id, business_date, window_end, inserted, skipped, cancelled, failed, conflicts jsonb array, started_at, finished_at | `GenerationRunResult` (PC-S2-05) |

Not in the MVP schema: `fault_tickets` (P1, not accepted).

## Rules the database enforces

* One visit per plan per date, whatever its status. A job's `system_id` always equals its plan's.
* Job status machine (CONTRACTS.md): allowed changes are scheduled→assigned, assigned→scheduled, assigned→in_progress, in_progress→completed, scheduled/assigned/in_progress→cancelled, cancelled→scheduled. Scheduled and cancelled have no technician; assigned, in_progress and completed have one. Reschedule and reassign only while scheduled/assigned.
* New jobs from app users start `scheduled`. Completed jobs, inspections, reports and audit rows cannot be changed or deleted. Jobs are never deleted (cancel instead).
* Completion happens only through `public.complete_job` (below).
* Assigned technicians must be active `technician` profiles.
* Replacing a component marks the old one `replaced` in the same insert; it can be replaced only once and only on the same system.
* `version` bumps on every job and plan change (send `expectedVersion`, update `... where id = $1 and version = $2`, 0 rows → 409). Plan `revision` bumps when `interval_months` or `anchor_date` change.
* At most 10 photos per job.

## Access (row level security)

| Data | Coordinator | Technician | Anonymous |
| --- | --- | --- | --- |
| customers, sites, solar_systems, components | read, insert, update | read only those linked to their non-cancelled jobs | none |
| maintenance_plans | read, insert, update | none | none |
| maintenance_jobs | read, insert, update | read own; update own only to start (assigned → in_progress) | none |
| inspections, service_reports | read | read for own jobs; write only via `complete_job` | none |
| inspection_photos (+ storage bucket `inspection-photos`, private) | read | register/upload on own assigned or in-progress job; read own jobs | none |
| profiles | read all | read own | none |
| checklist_templates | read | read | none |
| maintenance_job_events, scheduler_runs | read | none | none |

No DELETE is allowed from the app on any table. Roles come from `profiles.role`; the client never sends a role. New Auth users get a profile only when `app_metadata.role` is set (trigger) or through the admin-only `private.assign_role(email, role, display_name, active)`.

## Functions

`public.complete_job(p_job_id uuid, p_checklist_version int, p_answers jsonb, p_notes text, p_photo_ids uuid[], p_typed_name text, p_idempotency_key uuid, p_report_snapshot jsonb) returns service_reports`

Called by the assigned technician (`supabase.rpc('complete_job', {...})`). In one transaction: inserts the inspection, links the photos, completes the job and stores the report. The same idempotency key returns the same report; a different key on a completed job is a 409. The API validates the answers against the template and builds `ReportSnapshot` first.

## Error mapping for API handlers

| SQLSTATE | Meaning | HTTP / `ApiErrorCode` |
| --- | --- | --- |
| `PT400` | business validation (e.g. inactive technician) | 400 VALIDATION_FAILED |
| `23514` check_violation, `23503` foreign_key_violation, `23502` not_null_violation | invalid input | 400 VALIDATION_FAILED |
| `PT403`, `42501` insufficient_privilege (RLS insert/update refused) | not allowed for this role | 403 FORBIDDEN |
| `PT404`, or 0 rows on a read/update by id that RLS hides | missing or out of scope | 404 NOT_FOUND |
| `PT409` | illegal transition, immutable record, already completed, checklist version changed | 409 CONFLICT |
| `23505` unique_violation | duplicate (plan, date) or serial | 409 CONFLICT |
| 0 rows on `update ... and version = $expected` for a visible row | stale edit | 409 CONFLICT |

Messages raised with `PT*` codes are written to be safe to show. Never return raw database or RLS errors for other codes.

## Deviations from CONTRACTS.md (for the lead's attention)

* Added tables not named in the contract entity list: `maintenance_job_events` (the contract's "mutation audit"), `checklist_templates` (the "versioned template"), `scheduler_runs` (the scheduler's run log).
* Inspection confirmation stored as `acknowledged_by` / `acknowledged` / `acknowledged_at` (contract names) and mapped to `CustomerConfirmation { typedName, acknowledged, confirmedAt }`.
* Photo storage paths are `<job id>/<photo id>.<ext>` inside the private bucket `inspection-photos`. D07 (retention and consent) is still open: no real customer photos until it is decided.
* Supabase grants new tables to `anon` by default: any later migration must enable RLS and revoke `anon` on its tables.
