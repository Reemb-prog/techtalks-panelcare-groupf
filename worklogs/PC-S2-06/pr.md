# feat(PC-S2-06): real dispatch APIs and live data in dispatch and planner screens

Local task ID: PC-S2-06
Actual Jira issue key and URL: **[FILL: Jira key and URL for PC-S2-06]**
Sprint / member / reviewer: S2 / Mahdi Dagher (owner; code written by the assistant in Rand Al Yaman's clone at Rand's request) / **[FILL: non-author reviewer]**
Target main | Review-ready day: December 11, 2026 | **Merge `lead/config-pc-s2-07-routes` first** (gives this task the `/api/technicians` folder)

## User outcome and boundary

- `GET /api/jobs`: filtered, paged job list with customer, site, system, city, technician and report id. Technicians always get only their own jobs, whatever the filters.
- `GET /api/jobs/:id`: a job the caller can't see is 404.
- `PATCH /api/jobs/:id`: one action per request (assign, unassign, reschedule, start, cancel, reactivate) with `expectedVersion`. The approved state machine runs first for clear errors, then one version-guarded update; the database trigger re-checks every transition.
- `GET /api/technicians`: coordinators only.
- Dispatch and planner screens use real dispatch, plan, generation and registry data when Supabase is configured, and drop the "simulated" notices; without it, the S1 mocks stay.

Not in this PR: the `/api/jobs/:id/complete` route (needs PC-S2-07 merged first), switching the technician screens (PC-S2-07's folder), Playwright (PC-S3-07).

## Approved plan and dependencies

- Plan: `worklogs/PC-S2-06/plan.md`. Approval as reported by Rand on December 11; not verified in Jira.
- Contract: unchanged (`src/types/dispatch.ts`, `jobPatchSchema`, `job-status.ts`).
- Merged dependencies: PC-S2-01 (#26), PC-S2-03 (#27). Uses the PC-S2-04 and PC-S2-05 routes from the browser; merge those first for the planner screens to work live.

## Test evidence (do not claim unexecuted checks)

* Unit and integration (mocked PostgREST), `src/__tests__/dispatch/dispatch.test.ts`, 12 tests: filters, exact paging, labels and report id; technicians forced to own jobs; search; bad queries 400; hidden job 404; route 401 with no-store; each coordinator action sends the exact version-guarded write; technician start own job only, self-assign/others' jobs 404, cancel 403, no writes; illegal transition and stale version 409 before writing; lost race 409; past date, blank reason, unknown action 400; inactive technician and taken date as field errors; error mapping without database text; technicians coordinator-only; browser adapter.
* Real database, test project `hbolsyvtgvhknyfilcmb`, each role impersonated, rolled back: other technician can't start Omar's job; Omar can't cancel (PT403) but starts his own; coordinator cancels, reactivates, assigns, reschedules; stale version changes nothing; inactive technician PT400; direct completion PT409; 6 audit events written.
* E2E: none (PC-S3-07).

Commands: `node scripts/ci.mjs` on Windows 11, December 11: PASS (lint, typecheck, Vitest 18 files / 184 tests, build). `node scripts/harness.mjs check` (with `CI=1`, clone set to `rand`): passes with the config from `lead/config-pc-s2-07-routes`; on main's config it flags only `src/app/api/technicians/route.ts`.

Manual checks: **[FILL: after merge, coordinator assigns and reschedules a visit in /dispatch and sees it persist after reload; technician sees only their own visits]**

Security/privacy: caller's own token only; no service key; RLS and the job guard trigger stay the final gate; responses carry no database text.

## Edge cases and rollback

- Covered: no session, inactive account, hidden job, illegal transition, stale version, concurrent edit (lost race), past date, taken date, inactive technician, database down.
- Rollback: revert the PR; screens fall back to mocks when Supabase isn't configured. No schema change.

## Where to look first

- `src/lib/services/dispatch/service.ts:170`: technicians always limited to their own jobs.
- `src/lib/services/dispatch/service.ts:233`: state machine before the write.
- `src/lib/services/dispatch/service.ts:264`: version-guarded single update.
- `src/features/dispatch/data-adapters.ts`: when screens switch to real data.

## Human reviewer

Reviewer name (must not be author): **[FILL: reviewer]**; owner: Mahdi Dagher
Result and follow-up: **[FILL: review result]**

Checklist:

* [x] Plan written before code (human-approved if decision-level, per D11)
* [ ] Work within allowed paths and acceptance tests (after the config PR merges)
* [x] Tests added for every behavior change (happy/misuse/error where relevant), without duplicate or snapshot-heavy tests
* [x] Actual checks passed or explicitly marked Blocked
* [x] No secrets/PII/unlicensed imagery
* [ ] Jira linked, reviewer requested, evidence captured
* [ ] Rebase/retest after main changed

🤖 Generated with [Claude Code](https://claude.com/claude-code)
