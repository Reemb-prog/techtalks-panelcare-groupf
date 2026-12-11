# feat(PC-S2-06): add the POST /api/jobs/:id/complete route

Local task ID: PC-S2-06 (follow-up to #28)
Actual Jira issue key and URL: **[FILL: Jira key and URL for PC-S2-06]**
Sprint / member / reviewer: S2 / Mahdi Dagher (owner; written by the assistant in Rand Al Yaman's clone at Rand's request) / **[FILL: non-author reviewer]**
Target main | Review-ready day: December 11, 2026

## User outcome and boundary

Adds the contract route `POST /api/jobs/:id/complete`, which technicians use to submit a finished visit. It is a thin wrapper around `completeJob` from PC-S2-07 (#30). It could not ship with #28 because that service was not in main yet.

Not changed: no service logic, contract, schema or screens.

## Approved plan and dependencies

- Plan: `worklogs/PC-S2-06/plan.md` ("Not in this PR" listed this route); the code matches the snippet in `worklogs/PC-S2-07/plan.md`.
- Merged dependencies: PC-S2-06 (#28), config (#29), PC-S2-07 (#30).

## Test evidence (do not claim unexecuted checks)

Tests added (docs/TESTING.md), per layer and paths covered (happy / misuse / error):

* Unit: none new; the completion logic is covered by the 19 tests in `src/__tests__/inspections/inspections.test.ts` (#30).
* Integration: `src/__tests__/dispatch/dispatch.test.ts` adds a route test: 401 without a session, contract error envelope, `Cache-Control: no-store`.
* E2E: none (PC-S3-07).
* Test exemption, if any, and why: none.

Commands, environment and exact result for lint / TypeScript / tests / build (full `node scripts/ci.mjs` run):
`node scripts/ci.mjs` on Windows 11, December 11: PASS (see the commit's CI run). `node scripts/harness.mjs check`: branch, sprint and owner OK; 2 changed paths plus this worklog, all allowed.

Manual desktop/mobile or Impeccable critique output and screenshots for UI: not applicable, no UI change.

Real API/DB/RLS/storage/scheduler tests for backend, when applicable: the database side (`complete_job`) was verified for PC-S2-07 (#30) on the test project, each role impersonated and rolled back.

Security/privacy review and image manifest entries, if applicable: no new logic; the service checks the caller's role and job ownership and uses only the caller's token.

## Edge cases and rollback

Empty/loading/error/denied/retry/concurrency: handled by the completion service (#30): replay, stale checklist, missing photos, wrong technician.

Migration or rollback impact: none. Reverting removes the route; technicians could no longer submit visits.

## Where to look first

- `src/app/api/jobs/[id]/complete/route.ts`: the only new code; confirm the import paths and the `params` handling.

## Human reviewer

Reviewer name (must not be author): **[FILL: reviewer]**; owner: Mahdi Dagher
Result and follow-up: **[FILL: review result]**

Checklist:

* [x] Plan written before code (human-approved if decision-level, per D11)
* [x] Work within allowed paths and acceptance tests
* [x] Tests added for every behavior change (happy/misuse/error where relevant), without duplicate or snapshot-heavy tests
* [x] Actual checks passed or explicitly marked Blocked
* [x] No secrets/PII/unlicensed imagery
* [ ] Jira linked, reviewer requested, evidence captured
* [ ] Rebase/retest after main changed
