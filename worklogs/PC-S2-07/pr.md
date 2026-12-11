# feat(PC-S2-07): technician screens use real jobs, checklist, photos and reports

Local task ID: PC-S2-07 (follow-up to #30)
Actual Jira issue key and URL: **[FILL: Jira key and URL for PC-S2-07]**
Sprint / member / reviewer: S2 / Tarek (owner; written by the assistant in Rand Al Yaman's clone at Rand's request) / **[FILL: non-author reviewer]**
Target main | Review-ready day: December 11, 2026

## User outcome and boundary

When the app is built with the public Supabase settings, the technician area now uses the real backend end to end:
- My Jobs and job details read `/api/jobs` (PC-S2-06, #28): only the technician's own visits.
- Start visit uses `PATCH /api/jobs/:id`.
- Checklist, photo upload, completion and the report use the PC-S2-07 routes (#30) and `POST /api/jobs/:id/complete` (PC-S2-06 follow-up).
- Wording: "Inspection completed (demo)" drops "(demo)" in live mode; "Demo session expired" and "This area is for demo technicians" lose "demo".

How: `src/features/technician/data-adapters.ts` (`useTechnicianAdapters`) switches dispatch and inspections to the real adapters, using the same switch as the dispatch, planner and registry screens. Without the Supabase settings, the S1 mocks stay.

Not changed: services, routes, contract, schema. The coordinator dashboard stats still come from mock data (no dashboard API in S2).

## Approved plan and dependencies

- Plan: `worklogs/PC-S2-07/plan.md` ("Not in this PR" listed this switch; handoff updated).
- Merged dependencies: PC-S2-06 (#28), config (#29), PC-S2-07 (#30). Needs the PC-S2-06 complete-route follow-up for submissions, and PC-S2-02 (real login) for live sessions.

## Test evidence (do not claim unexecuted checks)

Tests added (docs/TESTING.md), per layer and paths covered (happy / misuse / error):

* Unit: existing technician tests (15) pass with the hook.
* Integration: `src/__tests__/inspections/inspections.test.ts` adds a test that the browser inspections adapter calls the contract routes (`GET /api/checklist-template`, `POST /api/jobs/:id/complete`, `GET /api/reports/:id`).
* E2E: none (PC-S3-07).
* Test exemption, if any, and why: the screen switch itself is not rendered in tests; it is the same `liveDataConfigured()` switch already used by the dispatch and planner screens.

Commands, environment and exact result for lint / TypeScript / tests / build (full `node scripts/ci.mjs` run):
`node scripts/ci.mjs` on Windows 11, December 11: PASS. `node scripts/harness.mjs check`: branch, sprint and owner OK; all changed paths allowed.

Manual desktop/mobile or Impeccable critique output and screenshots for UI:
**[FILL: after PC-S2-02 is merged and Supabase is configured: a technician on a 375 px phone sees only their visits, starts one, uploads two photos, submits, and the coordinator opens the report with the photos]**

Real API/DB/RLS/storage/scheduler tests for backend, when applicable: unchanged backend; verified in #28 and #30.

Security/privacy review and image manifest entries, if applicable: no new data access; screens call the same routes, which enforce role and ownership.

## Edge cases and rollback

Empty/loading/error/denied/retry/concurrency: unchanged screen states; errors now come from the real API envelope.

Migration or rollback impact: none. Reverting returns the technician screens to mock data.

## Where to look first

- `src/features/technician/data-adapters.ts`: which adapters switch, and when.
- `src/features/technician/job-list.tsx:11` and `use-inspection-submission.ts:25`: the hook replaces the mock adapters.

## Human reviewer

Reviewer name (must not be author): **[FILL: reviewer]**; owner: Tarek
Result and follow-up: **[FILL: review result]**

Checklist:

* [x] Plan written before code (human-approved if decision-level, per D11)
* [x] Work within allowed paths and acceptance tests
* [x] Tests added for every behavior change (happy/misuse/error where relevant), without duplicate or snapshot-heavy tests
* [x] Actual checks passed or explicitly marked Blocked
* [x] No secrets/PII/unlicensed imagery
* [ ] Jira linked, reviewer requested, evidence captured
* [ ] Rebase/retest after main changed
