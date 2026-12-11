# PC-S2-06: Dispatch APIs and real data in the dispatch and planner screens

Sprint: S2 | Owner: mahdi | Reviewer: see authorship note
Jira key: see Jira (PC-S2-06) | PR: not opened (assistant writes it when review-ready) | Review-ready day: December 11, 2026
Plan review: routine task inside its allowed paths plus one route folder from `lead/config-pc-s2-07-routes`. Rand reported on December 11, 2026 that Reem approved the assistant completing the remaining S2 work; not independently verified in Jira.

**Authorship note:** Mahdi's task, written by the assistant in Rand Al Yaman's clone at Rand's request, after PC-S2-03 merged (#27). Needs a non-author reviewer and Mahdi's agreement as owner.

## Goal and scope
Real `GET /api/jobs`, `GET/PATCH /api/jobs/:id` and `GET /api/technicians`, and the dispatch and planner screens on real data when Supabase is configured.

## Implementation
- `src/lib/services/dispatch/service.ts` (PostgREST with the caller's own token):
  - list: filters (status, from/to, technician or unassigned, plan) in the database; exact paging via `Content-Range`; text search across joined labels after one read (capped at 1000). Technicians are always limited to `technician_id = self`, on top of RLS.
  - read: 404 for jobs the caller cannot see.
  - actions: Zod (`jobPatchSchema`), then the approved state machine (`evaluateTransition`) for clear 403/404/409/400, then one `PATCH ... id=eq&version=eq.expectedVersion`. Reschedule refuses past dates (Beirut today); a taken date returns 409 with a field error; cancel releases the technician. The `guard_job_update` trigger re-checks everything.
  - technicians: coordinators only.
- Routes: `src/app/api/jobs/`, `src/app/api/jobs/[id]/`, `src/app/api/technicians/` (folder added to PC-S2-06 by the lead config branch).
- `src/lib/services/dispatch/client.ts`: browser adapters for dispatch and for plans/generation (calls the PC-S2-04 and PC-S2-05 routes).
- `src/features/dispatch/data-adapters.ts`: `useDataAdapters()` swaps dispatch, maintenance and registry to the real adapters when Supabase is configured (same switch as PC-S2-03). Dispatch and planner screens use it; the "simulated" notices and "mock request" wording disappear in live mode.

## Not in this PR
- `src/app/api/jobs/[id]/complete/route.ts`: imports `completeJob` from PC-S2-07, which is not merged yet. Add after PC-S2-07 merges (code in PC-S2-07's worklog).
- Technician screens (`src/features/technician/`, PC-S2-07's folder) still read `useAdapters()`; switch them to the real dispatch/inspections adapters on the PC-S2-07 branch.
- Playwright two-role checks (PC-S3-07).

## Tests
- `src/__tests__/dispatch/dispatch.test.ts`, 12 tests (mocked PostgREST): list filters, exact paging, labels and report id; technicians forced to their own jobs; search; bad queries; hidden job 404 (including a defensive check if RLS ever leaked); route 401; coordinator assign/unassign/reschedule/cancel/reactivate send exact version-guarded writes; technician start only own job, self-assign and others' jobs 404, cancel 403, no writes; illegal transition and stale version 409 before writing; lost race 409; past date, blank reason, unknown action, missing technician 400 without writing; inactive technician and taken date mapped to field errors; error mapping without database text; technicians coordinator-only; browser adapter.
- Existing maintenance and dispatch screen tests pass with the hook.
- Real database (test project `hbolsyvtgvhknyfilcmb`, impersonating each role, rolled back): other technician sees 2 own jobs and cannot start Omar's (0 rows); Omar cannot cancel (PT403) but starts his own (1); coordinator cancels in progress, reactivates, assigns, reschedules (1 each), stale version 0 rows, inactive technician PT400, direct completion PT409; 6 audit events written.

## Evidence
`node scripts/ci.mjs`, December 11, Windows 11: PASS (lint, typecheck, 18 files / 184 tests, build).
`node scripts/harness.mjs check` (CI=1, clone set to `rand`): with the config from `lead/config-pc-s2-07-routes`, every changed path is allowed; on main's config `src/app/api/technicians/route.ts` is outside scope until that config PR merges.
Not run: HTTP calls with real sessions (seeded password not in repo); browser walkthrough.

## Developer review guide
Review next:
- `src/lib/services/dispatch/service.ts:170`: technicians always filtered to their own jobs.
- `src/lib/services/dispatch/service.ts:233`: state machine before the write.
- `src/lib/services/dispatch/service.ts:264`: version-guarded single update.
- `src/features/dispatch/data-adapters.ts`: when screens switch to real data.
Developer to fill or decide: reviewer; Mahdi's agreement; merge order (config PR, PC-S2-02, PC-S2-04, PC-S2-05, PC-S2-07, then this); browser check after merge.

## Handoff
Status: #28 merged. Follow-up (December 11): `src/app/api/jobs/[id]/complete/route.ts` added after PC-S2-07 merged (#30), with a route test. | Next: two-role E2E (PC-S3-07).
