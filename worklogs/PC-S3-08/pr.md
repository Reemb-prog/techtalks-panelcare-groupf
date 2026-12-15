# feat(PC-S3-08): protected daily scheduler cron, Vercel config and demo deploy/rollback runbooks

Local task ID: PC-S3-08
Actual Jira issue key and URL: KAN-30, https://techtalks-panelcare.atlassian.net/browse/KAN-30
Sprint / member / reviewer: S2 / Reem / Rand
Target main | Review-ready day: planned D11 (Dec 12), actually Dec 15 (S2 slipped; see progress.md)

## User outcome and boundary

The app is ready for one noncommercial Vercel demo, and Reem has a runbook to deploy it, smoke-test it and roll it back.

- **`GET /api/cron/maintenance`** (`src/app/api/cron/maintenance/route.ts`): the daily scheduler run for Vercel Cron.
  - It only connects to the existing `runCronGeneration` (PC-S2-05), which checks `Authorization: Bearer $CRON_SECRET` in constant time.
  - Only after that check does it call `generate_maintenance_jobs` with the server-only service-role key.
  - A missing or wrong secret gets 401 and the database is never called.
  - Missing configuration gets a generic 500.
- **`vercel.json`:** one cron at `0 3 * * *` UTC. Hobby only guarantees the hour; the scheduler catches up over its 90-day window without duplicates.
- **`docs/deployment/vercel-demo.md`:** the ordered checklist, with an evidence line per step:
  - eligibility (D08)
  - backup, then the 4 migrations
  - seed with a new password
  - private bucket, leaked-password protection, sign-ups off
  - Vercel env vars, deploy
  - a 13-row smoke table, then the phone test
- **`docs/deployment/rollback.md`:** app rollback (Instant Rollback, with first-deploy and schema-compatibility notes), database recovery (fix forward or restore, export first), stopping the cron, and rotating secrets.
- **`docs/RELEASE.md`:** links both runbooks. Cron step 5 now describes the real route. Evidence now goes in vercel-demo.md.

Intentionally not changed:
- No deploy, migration, secret or Jira change was made. All of those are Reem's manual steps after merge.
- `.github/workflows/deploy-check.yml` is not added. Hobby deploys are manual from Reem's CLI, and `quality.yml` already gates PRs.
- `supabase/seed.sql` is not touched (it is PC-S2-01's file; see Security).

Acceptance criteria:
- "Confirm free-plan eligibility and Git owner compatibility before deployment": runbook step 0. **Not yet confirmed.** Reem does this at deploy time.
- "Preview uses mock/isolated data; production secrets only in server env; database migrated deliberately": runbook §1–2. Secrets are server-only by design and checked by a test.
- "Daily cron protected with secret and manual recovery procedure; smoke and rollback documented": the route, its tests, vercel.json and rollback.md §C. Smoke is in runbook §4.

## Approved plan and dependencies

- Plan: `worklogs/PC-S3-08/plan.md`. It needed human approval under D11 (deployment tier). Approved by Rand, relayed by Reem, on 2026-12-15, before coding.
- Merged dependencies: PC-S2-02 (#31), PC-S2-03 (#27), PC-S2-06 (#28, #34), PC-S2-07 (#30, #35). The scheduler service is from PC-S2-05 (#33). PC-S3-06 (#36, CR-02 in #37) is the migration-rehearsal evidence.
- No contract, schema or role change.

## Test evidence (do not claim unexecuted checks)

Tests added (docs/TESTING.md):

* **Unit** (`src/app/api/cron/maintenance/route.test.ts`, 5 tests). Real route, real `process.env` via `vi.stubEnv`, mocked `fetch`, no network.
  * happy: the correct secret gives 200 with the run result and `Cache-Control: no-store`. The RPC URL, the service-role `apikey` and `{ p_plan_id: null }` are checked.
  * misuse: no header, `Bearer wrong` and a raw secret without `Bearer` all give 401 `UNAUTHENTICATED`, and the database is never called.
  * error: `CRON_SECRET` unset gives 500 "not configured", the service key is not echoed, and the database is never called.
  * the route exports only `GET`, with `force-dynamic`.
  * `vercel.json` has exactly one cron, pointing at the existing route file.

  Secret comparison and database-error mapping are already covered in `src/__tests__/scheduler/scheduler.test.ts` and are not repeated.
* **Integration:** none in CI, because there is no database in CI. The real denied and authorized cron calls are smoke rows 9–12 against the demo.
* **E2E:** none. No UI change. The cross-role smoke is PC-S3-07 (Tarek), against this deployment.

Commands run on 2026-12-15, Windows 11, Node 22, branch `s2/reem/pc-s3-08`:
- `npx vitest run src/app/api/cron`: PASS (1 file, 5 tests)
- `node scripts/ci.mjs`: PASS (lint, typecheck, 23 files / 254 tests, production build; the route table includes `ƒ /api/cron/maintenance`)
- `node scripts/harness.mjs check`: OK for PC-S3-08

Manual desktop/mobile: not applicable (no UI change). The real-phone test is runbook §5, after deploy.

Real API/DB/scheduler on the deployed demo: **not run yet**. Reem records it in `docs/deployment/vercel-demo.md` after merge: **[FILL: smoke result summary and demo URL, or "deploy after merge"]**

Security/privacy:
- The service-role key is server-only and used only after the secret check. It is never `NEXT_PUBLIC_`, and a test proves the 500 response doesn't contain it.
- **Found while planning:** `supabase/seed.sql:11` (PC-S2-01) contains a real demo password where `CHANGE-ME` belongs. Treat it as public. The runbook forbids using it on the demo. Fixing the file is outside this task's paths and was reported to the lead.

## Edge cases and rollback

- Empty or misconfigured env: fails closed with 500, and Vercel's cron log shows the failure.
- Denied: a missing or wrong secret gets 401 with no database call.
- Retry and missed days: a later run or a manual "Generate visits for all plans" catches up without duplicates (PC-S2-05, PC-S3-06 stress).
- Concurrency: a cron run overlapping a manual run is serialized by the scheduler's advisory lock. The true two-session run is still open in PC-S3-06 (Mahdi).
- Rollback: `docs/deployment/rollback.md`. This PR itself only adds a route and a cron entry, so reverting it removes the cron. No migration.

## Where to look first

1. `src/app/api/cron/maintenance/route.ts:8`: GET only, everything delegated to `runCronGeneration`. Make sure nothing else is exposed.
2. `vercel.json:3`: the schedule, `0 3 * * *` UTC (05:00 or 06:00 Beirut).
3. `docs/deployment/vercel-demo.md` §1, Seed: running the synthetic seed on the demo is a recorded lead decision with a fresh password, and overrides the seed's header.
4. `docs/deployment/vercel-demo.md`, "Known issue": the committed demo password.
5. `docs/deployment/rollback.md` §A, "First deploy": the fallback when there is no earlier deployment.

## Human reviewer

Reviewer name (must not be author): Rand
Result and follow-up: **[FILL: Rand's review result and any follow-ups]**

Checklist:

* [x] Plan written before code (human-approved, deployment tier, D11)
* [x] Work within allowed paths and acceptance tests
* [x] Tests added for every behavior change (happy/misuse/error), without duplicate or snapshot-heavy tests
* [x] Actual checks passed or explicitly marked Blocked (deploy and smoke marked not run)
* [x] No secrets/PII/unlicensed imagery added by this PR (an existing committed password is reported above)
* [ ] Jira linked, reviewer requested, evidence captured (Jira KAN-30 move and the reviewer request are for Reem)
* [x] Rebase/retest after main changed (branched from 0cec88a, the current main)

🤖 Generated with [Claude Code](https://claude.com/claude-code)
