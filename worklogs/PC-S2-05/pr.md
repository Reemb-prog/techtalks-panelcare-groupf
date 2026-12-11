# feat(PC-S2-05): transactional 90-day maintenance scheduler

Local task ID: PC-S2-05
Actual Jira issue key and URL: KAN-26, https://techtalks-panelcare.atlassian.net/browse/KAN-26
Sprint / member / reviewer: S2 / Rand Al Yaman / Reem W. Basho
Target main | Review-ready day: December 11, 2026 (planned D10, December 13)

## User outcome and boundary

This PR adds the real maintenance scheduler that replaces the S1 in-memory simulation.

- **`public.generate_maintenance_jobs`:** a database function that does a whole run in one transaction.
  - It creates a visit for every occurrence of each active plan in the rolling window [today in Beirut, +90 days), following D05: from the original anchor, clamped to month end.
  - It cancels unassigned visits that an edited plan no longer produces, with an audit reason.
  - It keeps assigned and in-progress ones and reports them as conflicts.
  - It logs the run in `scheduler_runs` and returns the frozen `GenerationRunResult`.
- **Rescheduled visits:** a visit the coordinator moved keeps covering its original date, so it is never re-created.
- **Edit reverted:** visits the scheduler itself cancelled come back. Visits a coordinator cancelled stay cancelled.
- **Paused plans:** skipped, as in the S1 mock.
- **`POST /api/maintenance/generate`:** manual run. Coordinators only, decided by the database. The client never sends a role or a business date.
- **Cron run logic (`runCronGeneration`):** works only with `Authorization: Bearer <CRON_SECRET>` and uses the server-only service-role key.

Not in this PR:
- The route file `src/app/api/cron/maintenance/route.ts` and the Vercel cron schedule. Config assigns `src/app/api/cron/` to PC-S3-08; the route is a 3-line wrapper given in the worklog handoff.
- Wiring the planner's Generate button to the real API (PC-S2-04/PC-S2-06).
- Moving `recurrence.ts`. It isn't needed, because the scheduler runs in the database.
- Stress timing and the migration rehearsal (PC-S3-06).

All five acceptance criteria are covered; the cron criterion is covered at the service layer.

## Approved plan and dependencies

- Plan: `worklogs/PC-S2-05/plan.md`. Reem approved it as a decision-level task (migration and recurrence implementation, D11), as reported by Rand on December 11; this was not independently verified in Jira.
- Contract: `docs/CONTRACTS.md` (recurrence policy D05, atomic scheduler contract) and `src/types/maintenance.ts`, unchanged.
- Merged dependencies: PC-S2-01 (#26) and PC-S1-03.
- Change requests: none. The frozen schema is unchanged; the migration only adds functions.

## Test evidence (do not claim unexecuted checks)

Tests added (docs/TESTING.md), per layer and paths covered (happy / misuse / error):

* Unit: `src/__tests__/scheduler/scheduler.test.ts` covers:
  * recurrence parity with the SQL scheduler on the seed plans
  * token extraction
  * the cron secret: right, wrong, wrong length, missing "Bearer", missing, unconfigured
  * database error mapping, without leaking raw database text
* Integration (same file, mocked PostgREST boundary):
  * Manual run:
    * 200 with the caller's own token
    * an empty body runs all plans
    * 401 without a session, 400 for a bad plan id or bad JSON, each without calling the database
    * 403 for a technician, 404 for an unknown plan
    * 500 on network failure and on an unexpected response shape
  * Cron run:
    * 200 with the service-role key
    * 401 for a missing or wrong secret or a user token, without calling the database
    * 500 when the secret or key isn't configured
  * The route returns the error envelope with `no-store`.

  Real database: `src/__tests__/scheduler/scheduler.sql` has 42 checks and is rolled back. It covers:
  * the D05 golden dates in SQL
  * first-run counts and dates
  * a repeated run inserts 0, and a duplicate (plan, date) is refused
  * a rescheduled visit is kept, and a coordinator's cancellation is kept
  * an edit cancels with an audit reason, and reverting it reactivates with an audit reason and no second row
  * assigned and in-progress conflicts
  * a completed visit is untouched, and a paused plan gets no visits
  * an unknown plan returns 404
  * technician 403, and a coordinator cannot choose the date
  * a coordinator run uses today in Beirut and is logged as manual
  * a service-role run is logged as cron, and `anon` is refused
* E2E: none. There are no screen changes.
* Test exemption, if any, and why: two truly parallel database sessions were not run. Concurrency rests on a transaction-wide advisory lock, `ON CONFLICT DO NOTHING` and UNIQUE(plan_id, scheduled_date), each exercised. Stress timing belongs to PC-S3-06.

Commands, environment and exact result for lint / TypeScript / tests / build (full `node scripts/ci.mjs` run):
`node scripts/ci.mjs` on Windows 11, December 11: PASS for lint, typecheck, Vitest (17 files, 184 tests) and the production build. `node scripts/harness.mjs check`: branch, sprint and owner OK; 6 changed paths, all inside the allowed paths.

Manual desktop/mobile or Impeccable critique output and screenshots for UI:
Not applicable. There are no UI changes.

Real API/DB/RLS/storage/scheduler tests for backend, when applicable:
These ran on the isolated test project `hbolsyvtgvhknyfilcmb`, with synthetic data only.
- **Dry run:** the migration and `scheduler.sql` ran together in one rolled-back transaction: `ALL SCHEDULER CHECKS PASSED (every change was rolled back)`.
- **Migration:** applied as version `20261211095330`.
- **Live smoke after applying:** the first run inserted 4 and skipped 3, a repeat inserted 0, a technician got PT403, and a coordinator run used today's Beirut date. It was rolled back, leaving 9 jobs and 0 runs.
- **Anonymous REST call:** POST to `/rest/v1/rpc/generate_maintenance_jobs` returned HTTP 401 (`42501 permission denied`).
- **Supabase advisors:** the only new finding is the intended "signed-in users can execute SECURITY DEFINER function" for `generate_maintenance_jobs`. The function checks the caller's role itself, as `complete_job` does.

Security/privacy review and image manifest entries, if applicable:
- The service-role key and the cron secret are read from server environment only and never from the request. The secret is compared in constant time, and the service key is used only after the secret matches.
- Run results and logs contain IDs and counts only, never customer data.
- Supabase reports leaked-password protection as off. That is an Auth setting outside this task; enable it on the demo project.
- No images were added, so the image manifest needs no entries.

## Edge cases and rollback

Empty/loading/error/denied/retry/concurrency:
- **Covered cases:** no active plans (all counts 0), paused plans, unknown plan (404), no session (401), technician (403), database unreachable (500 with a generic message).
- **Retry:** safe. A repeat run inserts nothing.
- **Concurrency:** two runs serialize on the advisory lock, and the UNIQUE constraint is the final guard.
- **Coordinator decisions are never overridden:** reactivation only undoes the scheduler's own cancellations (`Scheduler:` reason prefix).

Migration or rollback impact:
- The migration only adds functions; no table or column changes. It has been applied only to the isolated test project.
- Rollback before merge: drop `public.generate_maintenance_jobs`, `private.plan_occurrences`, `private.is_plan_occurrence` and `private.job_original_date`.
- After merge, Reem applies the migration to the demo project. A real run on the test project adds jobs, so reset and re-seed it before re-running the PC-S2-01 tests.

## Where to look first

The few file:line spots that need human judgment (from the worklog's Developer review guide):
- `supabase/migrations/20261211095330_scheduler.sql:71`: caller check. Coordinator vs service role or owner, technicians get PT403, and only system callers may set the date.
- `supabase/migrations/20261211095330_scheduler.sql:98`: step 1. Reactivation applies only to `Scheduler:` cancellations, and the original date covers rescheduled visits.
- `supabase/migrations/20261211095330_scheduler.sql:127`: step 2. What gets cancelled versus reported as a conflict.
- `src/lib/scheduler/service.ts:46` and `:125`: constant-time cron secret check; the service key is used only after the secret matches.
- `src/lib/scheduler/service.ts:56`: no raw database text reaches the client.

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
