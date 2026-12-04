# PC-S2-01: Supabase schema, foreign keys, Auth roles, RLS and seed data

Sprint: S2 | Owner: rand | Reviewer: reem
Jira key: KAN-22 | PR: not opened (assistant writes it when review-ready) | Planned start D1 (2026-12-02), review-ready day: D5 (2026-12-06)
Plan review: Approved by Reem, as reported by Rand in the session on 2026-12-04 (decision-level task per D11: schema, RLS, auth roles). Not independently verified in Jira or GitHub. | Approver: Reem (lead) | Date: 2026-12-04 (reported)
Schedule note: work started D3 (2026-12-04). The D2 schema-freeze list is one day late; it is published first because PC-S2-02, PC-S2-03 and PC-S2-07 start today against it.

## Goal and scope
Create the real Supabase Postgres database for the frozen PC-S1-03 contract:
* Migrations for every MVP table, enum, foreign key and constraint, plus a mutation audit for jobs.
* Database-enforced rules that the API must not be able to break: UNIQUE(plan, date), case-insensitive unique serials, the approved job status machine, immutable completed jobs/inspections/reports, replacement history.
* Auth roles: a `profiles` row per Supabase Auth user with role coordinator or technician; role assigned only from trusted `app_metadata` or an admin-only function.
* Row level security for the single workspace, and a private storage bucket for inspection photos.
* `complete_job` database function: the one transactional, idempotent way to complete a job (used by PC-S2-07).
* Synthetic seed (same IDs as the S1 fixtures), an isolated reset script, and SQL policy/constraint tests.
* `docs/data/schema-freeze.md`: the frozen table/column/enum list.

Out of scope: API route handlers (PC-S2-02/03/04/06/07), the scheduler logic (PC-S2-05; only its run-log table is created here), Next.js Supabase client code (PC-S2-02), fault tickets (P1).

## Dependencies to confirm merged
PC-S1-03 (merged), PC-S1-09 (merged 2026-11-27, API/DTO baseline approved at d058780). Contract unchanged since PC-S1-03.

## Allowed paths
* supabase/
* src/lib/supabase/
* docs/data/

## Implementation plan
1. `docs/data/schema-freeze.md`: tables, columns, types, enums, constraints, RLS summary, RPC, error codes, camelCase/snake_case mapping. Publish first.
2. `supabase/migrations/20261204101518_core_schema.sql`: enums, tables, constraints, indexes, `private` helper functions, triggers (updated_at, versions, job guard, audit, replacement, photo limit, immutability, technician check, new-user profile).
3. `supabase/migrations/20261204101542_rls_and_storage.sql`: RLS on every table, anon revoked, private `inspection-photos` bucket and storage policies.
4. `supabase/migrations/20261204101603_functions.sql`: `public.complete_job` (transactional, idempotent) and `private.assign_role` (admin-only role assignment).
5. `supabase/seed.sql`: synthetic demo users and the S1 fixture data, same UUIDs.
6. `supabase/reset_test_data.sql`: empties business tables on an isolated test project only.
7. `supabase/tests/rls_and_constraints.sql`: runs every check inside a transaction and rolls back.
8. `docs/data/README.md`: how to apply, seed, test and reset; where secrets live.

## Data and role boundaries
* Coordinator: read and write customers, sites, systems, components, plans, jobs; read everything else. No deletes anywhere (cancel or retire instead).
* Technician: read only their own jobs and the systems/sites/customers of their non-cancelled jobs; may only start their own assigned job; completes only through `complete_job`; uploads photos only to their own open job.
* Anonymous: no table access.
* Role comes from `profiles`, never from the client. `app_metadata` (not user-editable) seeds the profile.

## Test database
Rand's own Supabase project `hbolsyvtgvhknyfilcmb`, used as the isolated test database with synthetic data only (local Docker skipped because of a slow connection). Not the demo database. No real customer data, ever.

## Edge cases
Duplicate (plan, date) under concurrent generation; duplicate serial with different case; warranty before install; non-positive capacity; replacing an already-replaced component; assigning an inactive or non-technician profile; illegal status jumps; editing a completed job, inspection or report; technician reading another technician's job; technician writing registry data; repeated completion with the same or a different idempotency key; photo for someone else's job or over the limit; anonymous access.

## Acceptance criteria
* [x] Migrations for profiles, customers, sites, systems, components, plans, jobs, inspections, reports
* [x] Single workspace coordinator and technician RLS and storage policies tested with real user roles (table RLS tested; storage upload policy deferred to PC-S2-07)
* [x] Unique occurrence constraint and replacement history retained
* [x] Local seed and isolated reset documented
* [x] By D2 (published D3, one day late), publish a frozen table/column/enum list in docs/data/schema-freeze.md; any later change to it needs a CR in docs/DECISIONS.md

## Tests (docs/TESTING.md: lowest layer that catches the bug; happy, misuse and error paths)
Task test hint: supabase db reset on local-only; SQL policy and constraint tests
* Unit: none: no TypeScript logic in this task.
* Integration: `supabase/tests/rls_and_constraints.sql` against the test project, as real `authenticated` users (JWT claims) and `anon`: role visibility, write denials, status machine, uniqueness, checks, replacement history, `complete_job` idempotency, immutability, audit rows. Rolled back after running.
* E2E: none: no UI in this task (screens are wired in PC-S2-02/03/06/07).
* Skipped paths: storage upload policy not exercised by SQL tests (needs a real file upload through the Storage API); covered later by PC-S2-07.

## Evidence (Passed/Failed/Not run/Blocked; never claim an unexecuted check)
Harness check, node scripts/harness.mjs check: PASSED 2026-12-04 (branch/sprint/owner OK, 9 changed paths, all inside allowed paths).
Full run before review, node scripts/ci.mjs: PASSED 2026-12-04 (lint, typecheck, unit/contract tests, production build). No TypeScript changed in this task.
SQL migrations on the test project `hbolsyvtgvhknyfilcmb`: PASSED 2026-12-04. The assistant applied all 3 through the Supabase MCP (`apply_migration`); recorded versions 20261204101518 / 101542 / 101603. Files renamed to those versions so `supabase db push` sees them as applied; contents unchanged (checksums identical).
Supabase advisors after the migrations: no unexpected findings. Warnings are intended: `complete_job` is a SECURITY DEFINER function technicians may call (by design; it checks the caller itself); two UPDATE policies on maintenance_jobs (coordinator + technician, by design). Info: 7 foreign keys without an index (low volume, no change, would need a CR now that the schema is frozen); "unused index" is only because the database is empty.
Seed: PASSED 2026-12-04, run by Rand in the SQL editor with a locally typed demo password. Assistant confirmed the row counts: 4 profiles, 5 customers, 8 systems, 18 components, 5 plans, 9 jobs, 1 report, 1 checklist template.
SQL tests (`supabase/tests/rls_and_constraints.sql`): PASSED 2026-12-04. Run by Rand, then re-run unchanged by the assistant through the Supabase MCP: `ALL CHECKS PASSED (every change was rolled back)`. Covers 40 checks as real technician, coordinator and anon users: RLS visibility, write denials, status machine, UNIQUE(plan, date), case-insensitive serials, replacement history, `complete_job` idempotency and ownership, immutability, audit rows. A follow-up query confirmed the rollback left no changes.
Not covered: storage upload policy (needs a real file upload through the Storage API; PC-S2-07).

## Risk, security and UX review
* Schema freeze is one day late: teammates may have started from the contract alone; the freeze keeps contract names.
* D07 (photo retention/consent) is still open: the bucket and policies exist, but no real photos may be stored until Reem decides.
* Seed demo passwords are never committed: the seed refuses to run until a local password is typed in.
* Hosted test project instead of local Docker: must never be pointed at the demo database; the reset script names the project it is for.

## Developer review guide (assistant updates after every run; see CLAUDE.md)
Review next (file:line and what to check):
* `supabase/migrations/20261204101518_core_schema.sql` `private.guard_job_update`: must match the approved status machine; technicians may only start their own job.
* `supabase/migrations/20261204101542_rls_and_storage.sql`: every table has RLS; no DELETE policies; technician read rules go through the job they hold.
* `supabase/migrations/20261204101603_functions.sql` `public.complete_job`: ownership, idempotency, one transaction; `private.assign_role` revoked from app roles.
* `supabase/seed.sql`: the demo password is typed in the editor, never committed.
* `docs/data/schema-freeze.md` "Deviations": three extra tables and the confirmation column names.
Developer to fill or decide:
* Commit and push the branch, then open the PR from `worklogs/PC-S2-01/pr.md` with Reem as reviewer.
* Send `docs/data/schema-freeze.md` to Reem, Mahdi and Tarek today (they start against it on D3).
* Jira KAN-22: In Progress.

## Handoff
Status: Review-ready 2026-12-04: migrations, seed and SQL tests passed on the test project; CI passed | Files changed: docs/data/schema-freeze.md, docs/data/README.md, supabase/migrations/* (3), supabase/seed.sql, supabase/reset_test_data.sql, supabase/tests/rls_and_constraints.sql, this plan | Next step: Rand commits, pushes and opens the PR (pr.md) for Reem's review by D5 (2026-12-06). After merge, Reem applies the migrations (not the seed or reset) to the demo project.
