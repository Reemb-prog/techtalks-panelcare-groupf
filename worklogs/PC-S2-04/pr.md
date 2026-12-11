# feat(PC-S2-04): coordinator-only maintenance plan APIs with stale-edit detection

Local task ID: PC-S2-04
Actual Jira issue key and URL: **[FILL: Jira key and URL for PC-S2-04]**
Sprint / member / reviewer: S2 / Reem W. Basho (owner; code written by the assistant in Rand Al Yaman's clone at Rand's request) / **[FILL: non-author reviewer]**
Target main | Review-ready day: December 11, 2026

## User outcome and boundary

- `GET /api/maintenance-plans`: list with system, site and customer labels and the next visit date. Filters `systemId` and `status`, search `q`, sort by customer, paging.
- `POST /api/maintenance-plans`: create a plan for an existing, active system (201).
- `GET /api/maintenance-plans/:id` and `PATCH /api/maintenance-plans/:id`: read, edit the schedule, pause or resume, with `expectedVersion` (stale → 409).
- Coordinators only: the handler checks the caller's profile first (403), and RLS refuses as well. The role and the business date never come from the client.

Not in this PR: switching the planner screens to these APIs (`src/features/maintenance/` belongs to PC-S2-06); deferred plan edit-conflict rules (config: reduced scope).

## Approved plan and dependencies

- Plan: `worklogs/PC-S2-04/plan.md`. Routine task inside its allowed paths; approval as reported by Rand on December 11, not verified in Jira.
- Contract: `docs/CONTRACTS.md` rows for `/api/maintenance-plans`, `src/types/maintenance.ts`, `src/lib/validations/maintenance.ts`, all unchanged.
- Merged dependency: PC-S2-01 (#26). No schema change.

## Test evidence (do not claim unexecuted checks)

* Unit and integration (mocked PostgREST), `src/__tests__/plans/plans.test.ts`, 13 tests:
  * permissions: 401 without a session; technician and inactive refused on all four operations without reading plans
  * error mapping without database text
  * list: labels, next occurrence, paused → null, search, paging, filters passed to the database, invalid query
  * read: found, unknown, malformed id
  * create: happy path ignores client version/revision; invalid values, unknown system, inactive system and bad JSON persist nothing
  * update: version-guarded single statement, 409 stale, 404 missing, empty or invalid changes write nothing; database unreachable → safe 500
  * route: contract envelope and `no-store`
* Real database, test project `hbolsyvtgvhknyfilcmb`, rolled back: technician sees 0 plans and updates 0; stale version updates 0; correct version updates 1 and bumps version 1→2 with revision unchanged; a schedule edit bumps revision to 2.
* E2E: none; no screen changes.

Commands: `node scripts/ci.mjs` on Windows 11, December 11: PASS (lint, typecheck, Vitest 17 files / 180 tests, build). `node scripts/harness.mjs check` (with `CI=1`, clone set to `rand`): OK, 5 paths.

Not run: HTTP calls with a real coordinator session (the seeded test password is not in the repository).

Security/privacy: only the anon key and the caller's token are used; RLS stays the final gate; responses carry no database text; no images.

## Edge cases and rollback

- Covered: no session, technician, inactive account, unknown or malformed id, unknown or inactive system, invalid interval or date, empty change, stale version, database unreachable.
- Concurrency: the version check and the write are one UPDATE; the trigger increments `version`.
- Rollback: revert the PR. No data or schema change.

## Where to look first

- `src/lib/services/plans/service.ts:99`: coordinator check before any plan access.
- `src/lib/services/plans/service.ts:228`: version-guarded update and the 409/404 split.
- `src/lib/services/plans/service.ts:126`: next occurrence from the server's Beirut date.
- `src/lib/services/plans/service.ts:85`: error mapping.

## Human reviewer

Reviewer name (must not be author): **[FILL: reviewer]**; owner approval: Reem W. Basho
Result and follow-up: **[FILL: review result]**

Checklist:

* [x] Plan written before code (human-approved if decision-level, per D11)
* [x] Work within allowed paths and acceptance tests
* [x] Tests added for every behavior change (happy/misuse/error where relevant), without duplicate or snapshot-heavy tests
* [x] Actual checks passed or explicitly marked Blocked
* [x] No secrets/PII/unlicensed imagery
* [ ] Jira linked, reviewer requested, evidence captured
* [ ] Rebase/retest after main changed

🤖 Generated with [Claude Code](https://claude.com/claude-code)
