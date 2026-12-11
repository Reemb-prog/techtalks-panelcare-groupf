# PC-S2-04: Maintenance plan APIs

Sprint: S2 | Owner: reem | Reviewer: see authorship note
Jira key: see Jira (PC-S2-04) | PR: not opened (assistant writes it when review-ready) | Review-ready day: December 11, 2026
Plan review: routine task inside its own allowed paths (D11), no contract, schema or recurrence change. Rand reported on December 11 that Reem approved the assistant completing the remaining S2 work; not independently verified in Jira.

**Authorship note:** Reem's task, written by the assistant in Rand Al Yaman's clone at Rand's request. Needs a non-author reviewer and Reem's approval as owner.

## Goal and scope
Real `GET/POST /api/maintenance-plans` and `GET/PATCH /api/maintenance-plans/:id`, coordinator-only, Zod-validated, with explicit business-date handling and stale-edit detection. Reduced scope per config: plan edit-conflict and schedule-revision rules beyond the version check are deferred.

## Allowed paths
src/app/api/maintenance-plans/, src/lib/services/plans/, src/__tests__/plans/

## Implementation
- `src/lib/services/plans/service.ts`: PostgREST with the caller's own token (pattern of PC-S2-03).
  - Coordinator check from `profiles` before any plan access (403 for technicians and inactive accounts). RLS is the second layer.
  - List: filters `systemId` and `status` in the database; search `q`, sort by customer, paging on the server after one read (plans are one per system). `nextOccurrence` is computed on the server with the shared recurrence rules and today's date in Asia/Beirut; paused → null.
  - Create: validates, requires an existing active system, writes only the four plan fields (version and revision come from database defaults), 201.
  - Update: one `PATCH ... id=eq.X&version=eq.expectedVersion`; zero rows → 409 if the plan exists, else 404. The `guard_plan_update` trigger bumps version, bumps revision on schedule changes, and blocks moving systems.
  - Errors mapped to the contract envelope without database text.
- Routes in `src/app/api/maintenance-plans/`.
- Not done: switching the planner screens (`src/features/maintenance/`) to these APIs; that path belongs to PC-S2-06 per config.

## Tests
- `src/__tests__/plans/plans.test.ts`, 13 tests (mocked PostgREST): 401 without session; technician and inactive refused on all four operations without reading plans; error mapping; list labels, next occurrence, paused null, search, paging, filters passed through, invalid query; get, unknown and malformed id; create happy (ignores client version/revision), invalid values, unknown system, inactive system, bad JSON, each persisting nothing; update with version guard, 409 stale, 404 missing, empty or bad changes without writing; database unreachable → safe 500; route envelope and no-store.
- Real database (test project `hbolsyvtgvhknyfilcmb`, rolled back): technician sees 0 plans and updates 0; stale version updates 0; correct version updates 1 and bumps version 1→2, revision unchanged; a schedule edit bumps revision to 2.

## Evidence
`npx vitest run src/__tests__/plans`: PASS, 13 tests.
`node scripts/ci.mjs`, December 11, Windows 11: PASS (lint, typecheck, 17 files / 180 tests, build).
`node scripts/harness.mjs check` (with CI=1; this clone is set to member `rand`): OK, 5 paths.
Not run: HTTP calls with a real coordinator session (needs the seeded test password, which is not in the repo).

## Developer review guide
Review next:
- `src/lib/services/plans/service.ts:99`: coordinator check before any plan access.
- `src/lib/services/plans/service.ts:228`: version-guarded update and the 409/404 split.
- `src/lib/services/plans/service.ts:126`: next occurrence uses the server's Beirut date; paused plans have none.
- `src/lib/services/plans/service.ts:85`: error mapping hides database text.
Developer to fill or decide: non-author reviewer; Reem's approval; manual check with a real coordinator session once PC-S2-02 is merged.

## Handoff
Status: Review-ready | Next: PC-S2-06 wires the planner screens to these APIs.
