# feat(PC-S2-01): Supabase schema, RLS, auth roles and seed data

[PC-S2-01 / KAN-22](https://techtalks-panelcare.atlassian.net/browse/KAN-22) | Sprint 2 | Owner Rand Al Yaman | Reviewer Reem W. Basho | Target main | Review-ready December 4, 2026 (planned D5, December 6)

## User outcome and scope

This PR creates the real Supabase Postgres database for the frozen PC-S1-03 contract. It adds 13 tables with their enums, foreign keys and constraints, and a trigger-written audit log for jobs. The database itself enforces UNIQUE(plan, date), case-insensitive unique serial numbers, the approved job status machine, immutable completed jobs, inspections and reports, and component replacement history.

Roles are `coordinator` and `technician`, stored in `profiles`. A role is set only from trusted `app_metadata` or through the admin-only `private.assign_role`. Every table has row level security, `anon` has no access, and no table allows DELETE from the app. Inspection photos go in the private bucket `inspection-photos`. `public.complete_job` is the only way to complete a visit: it runs in one transaction and returns the same report when retried with the same key.

It also adds a synthetic seed that reuses the S1 fixture IDs, an isolated reset script, SQL policy and constraint tests, and the frozen table, column and enum list in [docs/data/schema-freeze.md](../../docs/data/schema-freeze.md).

Not in this PR: API route handlers (PC-S2-02/03/04/06/07), scheduler logic (PC-S2-05; only its run-log table is created here), Next.js Supabase client code and fault tickets (P1).

## Approved plan and dependencies

See the [worklog](./plan.md). Reem approved the plan on December 4 because the task changes the schema, RLS and the role model (D11), as reported by Rand; this was not independently verified in Jira. Dependencies PC-S1-03 and PC-S1-09 are merged. The contract is unchanged since PC-S1-03.

## Test evidence

- **Unit:** none. This task adds no TypeScript logic.
- **Integration:** `supabase/tests/rls_and_constraints.sql` ran on the isolated test project `hbolsyvtgvhknyfilcmb` as real technician, coordinator and `anon` users (JWT claims and roles, so RLS applies). It covers happy, misuse and error paths in 40 checks:
  - RLS visibility for each role
  - writes refused for technicians and `anon`
  - illegal status changes and completing a job without `complete_job`
  - duplicate (plan, date) and duplicate serial numbers that differ only in case or spaces
  - the warranty, capacity and interval checks
  - replacement history, and replacing a component twice
  - `complete_job` ownership, retries with the same key, and a second completion with a new key
  - immutable reports, roles that cannot be changed from the app, and audit rows with actor and reason

  Result: `ALL CHECKS PASSED (every change was rolled back)`. Rand ran it in the SQL editor and the assistant re-ran it unchanged through the Supabase MCP. A follow-up query confirmed nothing was kept.
- **E2E:** none. This task has no UI.
- **Exemption:** the storage upload policy is not exercised, because that needs a real file upload through the Storage API. PC-S2-07 covers it.
- **Migrations:** all three applied without errors on December 4. The files carry the version numbers the project recorded (`20261204101518`, `…101542`, `…101603`), so `supabase db push` treats them as applied.
- **Seed:** run with a demo password typed in the editor only. Row counts confirmed: 4 profiles, 5 customers, 8 systems, 18 components, 5 plans, 9 jobs, 1 report.
- **Supabase advisors:** no unexpected findings. Two warnings are intended: `complete_job` is a SECURITY DEFINER function that technicians may call (it checks the caller itself), and `maintenance_jobs` has two UPDATE policies, one per role. The info-level findings are 7 foreign keys without an index (low volume) and "unused index", which only appears because the database is new.
- `node scripts/harness.mjs check`: passed, with 9 changed paths, all inside the allowed paths.
- `node scripts/ci.mjs`: passed lint, typecheck, unit and contract tests, and the production build.
- **Security and privacy:** the data is synthetic only and no secrets are committed. The seed refuses to run until a password is typed in the editor. D07 (photo retention and consent) is still open, so no real photos may be stored.

## Edge cases and rollback

Covered:
- concurrent duplicate (plan, date)
- assigning an inactive technician or a non-technician
- illegal status jumps
- editing a completed job, inspection or report
- a technician reading or completing another technician's job
- repeated completion with the same key or a different key
- more than 10 photos on a visit
- anonymous access

Rollback: the migrations have been applied only to Rand's isolated test project. Before merge, a rollback there means dropping the objects or using a new test project. After merge, never edit an applied migration; add a new one, plus a CR if it changes the frozen schema. Never run the seed or the reset script on the demo project.

## Where to look first

- `supabase/migrations/20261204101518_core_schema.sql:423` `private.guard_job_update`: matches the approved status machine; technicians may only start their own assigned job.
- `supabase/migrations/20261204101542_rls_and_storage.sql:76`: job policies. Technicians read only their own jobs, and registry rows only through those jobs. There are no DELETE policies.
- `supabase/migrations/20261204101603_functions.sql:9` `public.complete_job`: ownership, retry handling and the single transaction. `private.assign_role` is revoked from the app roles (line 116).
- `docs/data/schema-freeze.md` "Deviations": three added tables (`maintenance_job_events`, `checklist_templates`, `scheduler_runs`) and the confirmation column names. These need the lead's agreement.

## Human reviewer

Reviewer: Reem W. Basho (lead; approves the schema, RLS and role model).
Result and follow-up: **[FILL: Reem's review result and any requested changes]**

Checklist:

* [x] Plan written before code (human-approved, decision-level, per D11)
* [x] Work within allowed paths and acceptance tests
* [x] Tests added for every behavior change (happy/misuse/error where relevant), without duplicate or snapshot-heavy tests
* [x] Actual checks passed or explicitly marked Blocked
* [x] No secrets/PII/unlicensed imagery
* [ ] Jira linked, reviewer requested, evidence captured
* [ ] Rebase/retest after main changed
