# feat(PC-S2-01): Supabase schema, RLS, auth roles and seed data

Local task ID: PC-S2-01
Actual Jira issue key and URL: KAN-22, https://techtalks-panelcare.atlassian.net/browse/KAN-22
Sprint / member / reviewer: S2 / Rand Al Yaman / Reem W. Basho
Target main | Review-ready day: December 4, 2026 (planned D5, December 6)

## User outcome and boundary

This PR creates the real Supabase Postgres database for the frozen PC-S1-03 contract.

- **Schema:** 13 tables with their enums, foreign keys and constraints, and a trigger-written audit log for jobs (`maintenance_job_events`).
- **Rules the database enforces:** UNIQUE(plan, date), case-insensitive unique serial numbers, the approved job status machine, immutable completed jobs, inspections and reports, component replacement history, and at most 10 photos per visit.
- **Roles:** `coordinator` and `technician`, stored in `profiles`. A role is set only from trusted `app_metadata` or through the admin-only `private.assign_role`.
- **Access:** every table has row level security, `anon` has no access, and no table allows DELETE from the app. Inspection photos go in the private storage bucket `inspection-photos`.
- **`public.complete_job`:** the only way to complete a visit. It runs in one transaction and returns the same report when retried with the same key.
- **Also added:** a synthetic seed that reuses the S1 fixture IDs, an isolated reset script, SQL policy and constraint tests, and the frozen table, column and enum list in `docs/data/schema-freeze.md`.

Not in this PR: API route handlers (PC-S2-02/03/04/06/07), scheduler logic (PC-S2-05; only its run-log table is created here), Next.js Supabase client code and fault tickets (P1).

All five acceptance criteria are covered: the migrations for every MVP table; coordinator and technician RLS tested as real user roles (the storage upload policy is deferred to PC-S2-07); the unique-occurrence constraint and replacement history; the seed and isolated reset documented; and the schema freeze published (on D3, one day late).

## Approved plan and dependencies

- Plan: `worklogs/PC-S2-01/plan.md`. Reem approved it on December 4 because the task changes the schema, RLS and the role model (D11), as reported by Rand; this was not independently verified in Jira.
- Contract: `docs/CONTRACTS.md` and `src/types/`, unchanged since PC-S1-03.
- Merged dependencies: PC-S1-03 and PC-S1-09 (API/DTO baseline at d058780).
- Change requests: none. The three tables added beyond the contract's entity list are listed for the lead under "Deviations" in `docs/data/schema-freeze.md`.

## Test evidence (do not claim unexecuted checks)

Tests added (docs/TESTING.md), per layer and paths covered (happy / misuse / error):

* Unit: none. This task adds no TypeScript logic.
* Integration: `supabase/tests/rls_and_constraints.sql` has 40 checks, run as real technician, coordinator and `anon` users (JWT claims and roles, so RLS applies). It runs in one transaction and rolls back.
  * Happy paths: role visibility, a technician starting their own job, `complete_job`, coordinator assign, cancel and reactivate, plan revision bump.
  * Misuse paths: technician writes to the registry, editing another technician's job, direct inspection insert, illegal status jumps, assigning an inactive technician or a non-technician, changing a role from the app, editing a report, deleting a job, anonymous reads.
  * Error paths: duplicate (plan, date), duplicate serial numbers that differ only in case or spaces, warranty before install, capacity at or below zero, zero interval, replacing a component twice, completing twice with a new key, and retrying with the same key (returns the same report).
* E2E: none. This task has no UI.
* Test exemption, if any, and why: the storage upload policy is not exercised, because that needs a real file upload through the Storage API. PC-S2-07 covers it.

Commands, environment and exact result for lint / TypeScript / tests / build (full `node scripts/ci.mjs` run):
`node scripts/ci.mjs` on Windows 11, December 4: PASS for lint, typecheck, unit and contract tests, and the production build. `node scripts/harness.mjs check`: branch, sprint and owner OK; 9 changed paths, all inside the allowed paths.

Manual desktop/mobile or Impeccable critique output and screenshots for UI:
Not applicable. There are no UI changes.

Real API/DB/RLS/storage/scheduler tests for backend, when applicable:
These ran on the isolated test project `hbolsyvtgvhknyfilcmb`, with synthetic data only.
- **Migrations:** all three applied without errors. The files carry the versions the project recorded (`20261204101518`, `…101542`, `…101603`), so `supabase db push` treats them as applied.
- **Seed:** ran successfully. Row counts confirmed: 4 profiles, 5 customers, 8 systems, 18 components, 5 plans, 9 jobs, 1 report.
- **SQL tests:** `ALL CHECKS PASSED (every change was rolled back)`. Run by Rand, then re-run unchanged by the assistant; a follow-up query confirmed nothing was kept.
- **Supabase advisors:** no unexpected findings. The two warnings are intended: technicians are allowed to call `complete_job`, which checks the caller itself, and `maintenance_jobs` has two UPDATE policies, one per role. The info-level findings are 7 foreign keys without an index (low volume) and "unused index", which only appears because the database is new.
- **Not covered:** API and scheduler tests are not part of this task.

Security/privacy review and image manifest entries, if applicable:
- Synthetic data only and no secrets committed. The seed refuses to run until a demo password is typed in the SQL editor.
- Roles never come from the client, and `private.assign_role` is revoked from every app role.
- D07 (photo retention and consent) is still open, so no real photos may be stored. No images were added, so the image manifest needs no entries.

## Edge cases and rollback

Empty/loading/error/denied/retry/concurrency:
- **Denied:** a technician who reads or writes outside their own jobs gets no rows or a 403-mapped error. `anon` is refused.
- **Retry:** `complete_job` with the same key returns the same report. A new key on a completed job raises PT409.
- **Concurrency:** UNIQUE(plan, date) blocks duplicate visits when generation runs twice at once. `version` bumps on every job and plan change, for optimistic concurrency. `complete_job` locks the job row.
- **Error mapping:** API error codes are documented in `docs/data/schema-freeze.md`.

Migration or rollback impact:
- The migrations have been applied only to Rand's isolated test project. Before merge, a rollback there means dropping the objects or using a new test project.
- After merge, never edit an applied migration. Add a new one, plus a CR if it changes the frozen schema.
- Reem applies the migrations to the demo project after review. The seed and the reset script must never run there.

## Where to look first

The few file:line spots that need human judgment (from the worklog's Developer review guide):
- `supabase/migrations/20261204101518_core_schema.sql:423` `private.guard_job_update`: matches the approved status machine; technicians may only start their own assigned job.
- `supabase/migrations/20261204101542_rls_and_storage.sql:76`: job policies. Technicians read only their own jobs, and registry rows only through those jobs. There are no DELETE policies.
- `supabase/migrations/20261204101603_functions.sql:9` `public.complete_job`: ownership, retry handling and the single transaction. `private.assign_role` is revoked from the app roles (line 116).
- `docs/data/schema-freeze.md` "Deviations": three added tables (`maintenance_job_events`, `checklist_templates`, `scheduler_runs`) and the confirmation column names. These need the lead's agreement.

## Human reviewer

Reviewer name (must not be author): Reem W. Basho
Result and follow-up: **[FILL: Reem's review result and any requested changes]**

Checklist:

* [x] Plan written before code (human-approved if decision-level, per D11)
* [x] Work within allowed paths and acceptance tests
* [x] Tests added for every behavior change (happy/misuse/error where relevant), without duplicate or snapshot-heavy tests
* [x] Actual checks passed or explicitly marked Blocked
* [x] No secrets/PII/unlicensed imagery
* [ ] Jira linked, reviewer requested, evidence captured
* [ ] Rebase/retest after main changed
