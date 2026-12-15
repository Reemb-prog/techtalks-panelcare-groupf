# Integration progress (lead maintained)

Date: 2026-12-15, two days after the planned S2 end (Dec 13).
Current phase: S2 close-out: release items PC-S3-07, PC-S3-08 and PC-S3-09 are not started.
Source of status: merged PR evidence on main (c794e8e) and the Jira states read on 2026-12-15. Assistant success reports do not count as evidence.

## Done (merged to main)

| Item | Jira (state on Dec 15) | Owner | Evidence |
| --- | --- | --- | --- |
| PC-S1-01 … PC-S1-09 (mock UI, UX signoff, contract freeze) | KAN-13 … KAN-21 Done | all | Merged through 1166d58 |
| PC-S2-01 Schema, RLS, auth roles, seed | KAN-22 **To Do (stale)** | Rand | PR #26 |
| PC-S2-02 Server session and live login | KAN-23 **To Do (stale)** | Reem | PR #31 |
| PC-S2-03 Registry APIs and live screens | KAN-24 Done | Mahdi | PR #27 |
| PC-S2-04 Plan APIs (reduced) | KAN-25 **To Do (stale)** | Reem | PR #32 |
| PC-S2-05 90-day scheduler | KAN-26 **To Do (stale)** | Rand | PR #33 |
| PC-S2-06 Dispatch APIs and live planner | KAN-27 Done | Mahdi | PRs #28, #34 |
| PC-S2-07 Inspections, photos, reports, live technician flow | KAN-28 **To Do (stale)** | Tarek | PRs #30, #35 |

Verified 2026-12-15 on main c794e8e: `node scripts/ci.mjs` passed (lint, typecheck, unit/contract tests, production build). Not covered by that run: browser E2E, the database, storage and the deployment.

## In progress

| Item | Jira | Owner | Note |
| --- | --- | --- | --- |
| PC-S3-06 Scheduler stress and migration rehearsal | KAN-33 To Do, still titled "(DEFERRED)" | Mahdi (started by Rand) | PR #36 merged as work in progress before the config change (CR-02). Stress test and rehearsal passed on the isolated test project. Left: two-session concurrency run, `docs/test-results/scheduler.md`, a Vitest test for the rehearsal generator. |

## Not started (S2 release items, past due)

| Item | Jira | Owner | Blocked by |
| --- | --- | --- | --- |
| PC-S3-08 Vercel/Supabase demo with rollback | KAN-30 To Do | Reem | Human steps: apply the 4 migrations to the demo database, set the Supabase env vars in Vercel, turn on leaked-password protection. Deploy needs explicit authorization (D08 still Conditional). |
| PC-S3-07 Cross-role E2E smoke | KAN-29 To Do | Tarek | A running backend (the demo or a local Supabase) |
| PC-S3-09 Final acceptance and release signoff | KAN-31 To Do | Reem | PC-S3-06, PC-S3-07, PC-S3-08 |

## Decisions and process changes

* CR-02 (2026-12-15): PC-S3-06 brought back into S2 after the fact. Owner changed to Mahdi for the follow-up.
* Process gap: PR #36 was merged while still marked work in progress and before its config PR. Merges need the config change first and a review-ready description with no `[FILL]` left.
* Seed password (2026-12-15, lead decision): `supabase/seed.sql` now commits the public throwaway demo password `password1234` for the synthetic accounts, replacing the different value committed in PC-S2-01 (f60007f). The 12-character guard is unchanged. Accounts on projects seeded before today still have the old password until they are changed or reseeded. The deploy runbook still asks for a different password on the internet-facing demo.
* Process gap: Jira lags main by five items. Move items to Done when they merge.

## Failed or blocked

* Nothing failing on main.
* The schedule has slipped: S2 ended Dec 13 and the demo, E2E smoke and signoff are still open. The lead needs to set a new end date (a change to D03) or accept a partial release.
* Open decisions that block release: D08 hosting terms (Conditional), D07 image storage policy (Needs review), D06 Tarek concurrence, D10 PR approval policy (Proposed).

## Next

1. Merge this lead PR. Then Mahdi runs `node scripts/harness.mjs start PC-S3-06` from main and finishes the items listed above. Tarek reviews.
2. Reem: PC-S3-08 deploy steps, followed by a phone test on the demo URL.
3. Tarek: PC-S3-07 smoke run against the demo.
4. Reem: PC-S3-09 signoff. Move the Jira items to Done as their PRs merge.
