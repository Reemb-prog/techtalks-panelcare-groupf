# PC-S2-05: Transactional 90-day maintenance scheduler

Sprint: S2 | Owner: rand | Reviewer: reem
Jira key: KAN-26 | PR: not opened (assistant writes it when review-ready) | Planned start D6, review-ready day: D10
Plan review: Approved by Reem, as reported by Rand in the session on 2026-12-11 ("Reem gave me the approval for everything"); decision-level per D11 (migration, recurrence policy implementation). Not independently verified in Jira or GitHub. | Approver: Reem (lead) | Date: 2026-12-11 (reported)
Schedule note: started D8 (2026-12-11), review-ready the same day; PR day D10 is 2026-12-13.

## Goal and scope
The real job generator for maintenance plans, replacing the S1 in-memory simulation:
* One database function, `public.generate_maintenance_jobs`, does a whole run in ONE transaction: for every active plan (or one plan) it inserts the occurrences of the rolling window [business today, +90 days), cancels unassigned visits the plan no longer produces, reports assigned/in-progress ones as conflicts, and writes a `scheduler_runs` row. It returns the frozen `GenerationRunResult` shape.
* `POST /api/maintenance/generate`: manual run, coordinator session only.
* `runCronGeneration` in `src/lib/scheduler/service.ts`: the scheduled run, accepted only with `Authorization: Bearer <CRON_SECRET>`; calls the database with the server-only service-role key. The route file `src/app/api/cron/maintenance/route.ts` belongs to PC-S3-08 (config gives `src/app/api/cron/` to that task); it is a 3-line wrapper (see Handoff).

Out of scope: the cron route file and Vercel cron schedule (PC-S3-08), wiring the planner screen's "Generate" button to the real API (maintenance screens belong to PC-S2-04/PC-S2-06), moving `recurrence.ts` to `src/lib/scheduler/` (not needed: the scheduler logic runs in the database; the move would touch maintenance screens' imports), stress timing and migration rehearsal (PC-S3-06).

## Dependencies to confirm merged
PC-S2-01 (merged, PR #26), PC-S1-03 (merged).

## Allowed paths
* src/lib/scheduler/
* src/app/api/maintenance/generate/
* supabase/migrations/
* src/__tests__/scheduler/
All changed files are inside these paths (`node scripts/harness.mjs check` passes). The SQL tests live in `src/__tests__/scheduler/scheduler.sql` for that reason.

## Implementation
1. `supabase/migrations/20261211095330_scheduler.sql` (applied to the test project as version 20261211095330):
   * `private.plan_occurrences(anchor, interval, from, to)`: anchor + k × interval months from the ORIGINAL anchor; Postgres `date + interval 'n months'` clamps to month end exactly like D05. `private.is_plan_occurrence`, `private.job_original_date` (from the job's `created` audit event). No app role can execute these helpers.
   * `public.generate_maintenance_jobs(p_plan_id uuid default null, p_business_date date default null)` returns jsonb, SECURITY DEFINER:
     - Caller: coordinator (manual run, `requested_by` = caller) or service role / database owner (cron). Technicians: PT403. Anonymous: no EXECUTE.
     - Business date = today in Asia/Beirut, computed in the database. Only service role / owner may pass `p_business_date` (catch-up, tests); a coordinator gets PT403.
     - Transaction-wide advisory lock so two runs never interleave; inserts use `ON CONFLICT (plan_id, scheduled_date) DO NOTHING` (UNIQUE constraint is the final guard).
     - Rescheduled visits: the job's ORIGINAL date counts as covering the occurrence, so a visit the coordinator moved is never re-created, and is never cancelled for being on a "wrong" date.
     - Plan edited: open jobs in the window whose scheduled AND original dates are no longer occurrences → scheduled ones are cancelled with reason `Scheduler: plan schedule changed (revision N)`; assigned / in_progress become conflicts (`assigned_job_no_longer_valid` / `in_progress_job_no_longer_valid`); completed and cancelled are untouched.
     - Reactivation: a visit cancelled BY THE SCHEDULER whose date becomes valid again (edit reverted) goes back to scheduled with an audit reason, counted in `inserted` (no second row). A visit a coordinator cancelled stays cancelled (counted in `skipped`).
     - Paused plans: skipped (no inserts, no cancellations), same as the S1 mock.
2. `src/lib/scheduler/service.ts`: token extraction (header, then Supabase cookie, same as PC-S2-03), body validation with `generateJobsSchema`, PostgREST RPC call, error mapping to the contract envelope, cron secret check with constant-time compare, `toResponse`.
3. `src/app/api/maintenance/generate/route.ts` (POST).

## Data and role boundaries
* Coordinator: manual run for all plans or one plan. Never chooses the business date and never sends a role.
* Technician: 403 (decided by the database). No session: 401 at the route. Anonymous key alone: refused by Postgres (verified live: HTTP 401, 42501).
* Cron: only with the server secret; the service-role key never leaves the server and is never read from the request.
* Error mapping: PT403/42501 → 403, PT404 → 404, PT400 → 400, PT409 → 409, 401/PGRST3xx → 401, anything else → 500 with a generic message (no raw database text).

## Acceptance criteria
* [x] Daily rolling 90-day generation is deterministic for anchor dates and selected timezone (business date computed in the DB in Asia/Beirut; golden dates identical in SQL and TypeScript)
* [x] Duplicate repeated and concurrent invocations prevented by DB unique constraint and atomic insert (advisory lock + ON CONFLICT + UNIQUE; repeated run inserts 0)
* [x] Month-end/leap-year/paused/edited/assigned/completed scenarios pass
* [x] Manual generation requires coordinator; cron endpoint requires server secret (cron logic and tests here; route file in PC-S3-08)
* [x] 90-day golden dates pass for month ends, leap years, pause/edit, repeated/concurrent calls

## Tests (docs/TESTING.md: lowest layer that catches the bug; happy, misuse and error paths)
* Unit (`src/__tests__/scheduler/scheduler.test.ts`, 17 tests): recurrence parity with the SQL scheduler on the seed plans; token extraction; cron secret (right, wrong, wrong length, no "Bearer", missing, unconfigured); database error mapping without leaking raw text. Existing `src/lib/__tests__/recurrence.test.ts` golden dates and Beirut business-day tests still pass.
* Integration (same file, mocked PostgREST boundary): manual run 200 with the caller's token and body `{p_plan_id}`, empty body → all plans, 401 without session (no database call), 400 for bad plan id / bad JSON (no database call), 403 technician, 404 unknown plan, 500 on network failure and unexpected shape; cron 200 with the service key, 401 for missing/wrong secret or a user token (no database call), 500 when unconfigured; route handler returns the error envelope with `Cache-Control: no-store`.
* Integration, real database (`src/__tests__/scheduler/scheduler.sql`, 42 checks, rolled back): D05 golden table in SQL; first run counts and dates; repeated run inserts 0 and duplicate insert fails; rescheduled visit kept; coordinator cancellation kept; edit → cancel with audit; revert → reactivation with audit, no second row; assigned and in-progress conflicts; completed visit untouched; paused plan; unknown plan 404; technician 403; coordinator cannot pick the date; coordinator run uses today in Beirut and is logged as manual; service role logged as cron; anon refused.
* E2E: none: no screen changes in this task.
* Skipped paths: two truly parallel sessions were not run (one SQL session); concurrency rests on the transaction-wide advisory lock, ON CONFLICT and the UNIQUE constraint, each exercised. Stress timing stays in PC-S3-06.

## Evidence (Passed/Failed/Not run/Blocked; never claim an unexecuted check)
SQL tests, dry run: PASSED 2026-12-11. The assistant ran the migration and `scheduler.sql` together inside one rolled-back transaction on the test project `hbolsyvtgvhknyfilcmb`: `ALL SCHEDULER CHECKS PASSED (every change was rolled back)`.
Migration: APPLIED 2026-12-11 through the Supabase MCP, recorded as 20261211095330. Only the line-4 comment of the file changed after applying (path references).
Live smoke after applying: PASSED (first run 4 inserted / 3 skipped, repeat 0 inserted, technician PT403, coordinator business date = today in Beirut); rolled back, database still 9 jobs and 0 runs.
Live REST check: anonymous POST to `/rest/v1/rpc/generate_maintenance_jobs` → HTTP 401, `42501 permission denied`.
Supabase security advisors: the only new finding is the intended "signed-in users can execute SECURITY DEFINER function" for `generate_maintenance_jobs` (it checks the caller's role itself), same as `complete_job`. Also listed: leaked-password protection is off (Auth setting, not this task; recommend enabling on the demo project).
Harness check, node scripts/harness.mjs check: PASSED 2026-12-11 (6 changed paths, all in scope).
Full run before review, node scripts/ci.mjs: PASSED 2026-12-11 (lint, typecheck, 17 files / 184 Vitest tests, production build).
Manual checks: not applicable (no UI).

## Risk, security and UX review
* SECURITY DEFINER function callable by coordinators: it re-checks the role itself and only touches plans, jobs and the run log.
* The cron run needs `CRON_SECRET` and `SUPABASE_SERVICE_ROLE_KEY` on the server (both already in `.env.example`); without them the cron run answers 500 and the manual run still works.
* Running the scheduler for real on the shared test project adds jobs and breaks the PC-S2-01 test's fixed counts; every scheduler test here is rolled back. Run `reset_test_data.sql` + `seed.sql` before re-running the PC-S2-01 tests after any real run.
* Reactivation only undoes the scheduler's own cancellations (reason prefix `Scheduler:`), so coordinator decisions are never overridden.

## Developer review guide (assistant updates after every run; see CLAUDE.md)
Review next (file:line and what to check):
* `supabase/migrations/20261211095330_scheduler.sql:71` caller check: coordinator vs service role / owner; technician PT403; only system callers may set the date.
* `supabase/migrations/20261211095330_scheduler.sql:98` step 1: reactivation only for `Scheduler:` cancellations; original-date coverage for rescheduled visits.
* `supabase/migrations/20261211095330_scheduler.sql:127` step 2: what gets cancelled vs reported as a conflict.
* `src/lib/scheduler/service.ts:46` and `:125`: constant-time cron secret; service key only after the secret matches.
* `src/lib/scheduler/service.ts:56`: no raw database text reaches the client.
Developer to fill or decide:
* Reem: add `src/app/api/cron/maintenance/route.ts` in PC-S3-08 (3 lines, below) and the Vercel cron schedule; set `CRON_SECRET` and `SUPABASE_SERVICE_ROLE_KEY` on the server.
* Reem: enable leaked-password protection in Supabase Auth on the demo project.
* Jira KAN-26: In Review once the PR is open.

## Handoff
Status: Review-ready 2026-12-11 | Files changed: supabase/migrations/20261211095330_scheduler.sql, src/lib/scheduler/service.ts, src/app/api/maintenance/generate/route.ts, src/__tests__/scheduler/scheduler.test.ts, src/__tests__/scheduler/scheduler.sql, this plan, pr.md | Next step: Reem reviews the PR. After merge, Reem applies the migration to the demo project; PC-S3-08 adds the cron route:
```ts
import { runCronGeneration, toResponse } from "../../../../lib/scheduler/service";
export const dynamic = "force-dynamic";
export async function GET(request: Request) { return toResponse(await runCronGeneration(request)); }
```
