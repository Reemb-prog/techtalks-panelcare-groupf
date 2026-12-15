# PC-S3-08: Vercel/Supabase demo deployment with rollback (reduced)

Sprint: S2 | Owner: reem | Reviewer: rand
Jira key: KAN-30 | PR: not opened (the assistant writes it when it is review-ready) | Planned start D8, review-ready day D11 (Dec 12). Started Dec 15, past due (see progress.md).
Plan review: **Approved** (D11 deployment tier) | Approver: Rand, approval relayed by Reem in chat | Date: 2026-12-15

## Goal and scope

A single noncommercial demo of PanelCare on Vercel Hobby, backed by a Supabase project that holds only synthetic data. It includes a protected daily scheduler cron and a written rollback procedure. Code in this PR is limited to the cron route and `vercel.json`. Everything else is runbook and evidence. **The assistant deploys nothing, applies no migrations and sets no secrets.** Reem does each of those by hand, after this plan is approved.

Not in scope:
* a separate staging environment (deferred by CR-01)
* a custom domain
* `.github/workflows/deploy-check.yml`, because Hobby deploys are manual from Reem's CLI (docs/HOSTING_COSTS.md). PR CI already runs `quality.yml`. Dropping this path is recorded here instead of adding an empty workflow.
* a Next 16 upgrade (handled in the handoff, not here)

## Dependencies to confirm merged

PC-S2-02 (#31), PC-S2-03 (#27), PC-S2-06 (#28, #34) and PC-S2-07 (#30, #35) are all on main (0cec88a). In Jira, KAN-23 and KAN-28 still show To Do, which is stale. PC-S3-06 (scheduler and migration evidence) is merged as a work in progress. Its two-session concurrency run is still open. That is a risk for the cron path (see Risk), not a blocker for the deploy.

## Allowed paths

* vercel.json
* docs/RELEASE.md
* docs/deployment/vercel-demo.md
* docs/deployment/rollback.md
* src/app/api/cron/ (includes the route test, at `src/app/api/cron/maintenance/route.test.ts`)
* .github/workflows/deploy-check.yml (not used, see scope)

Evidence goes in `docs/test-results/release.md`, per RELEASE.md step 5. That path is not in this task's list, so the release evidence is recorded in `docs/deployment/vercel-demo.md` instead. Moving it is up to PC-S3-09.

## Implementation plan

### A. Code (assistant, after plan approval)

1. **`src/app/api/cron/maintenance/route.ts`:** `GET` → `toResponse(await runCronGeneration(request))`, with `dynamic = "force-dynamic"`. `runCronGeneration` already exists in src/lib/scheduler/service.ts:125 (PC-S2-05). It does the following:
   * checks `Authorization: Bearer <CRON_SECRET>` in constant time
   * calls `generate_maintenance_jobs` with the server-only service-role key
   * returns 401 for a missing or wrong secret, and a generic 500 when it isn't configured
   * the service-role key never leaves the server

   Vercel Cron sends `Authorization: Bearer $CRON_SECRET` on its own. No POST handler, so any other method gets 405.
2. **`vercel.json`:** one cron, `{ "path": "/api/cron/maintenance", "schedule": "0 3 * * *" }`. That is 03:00 UTC, 05:00 or 06:00 Beirut. Hobby only promises hourly precision. The scheduler catches up over the 90-day window and doesn't duplicate visits (PC-S2-05, PC-S3-06 stress results), so a late or missed run only delays visit creation. Nothing else goes in `vercel.json`: no region or rewrites.

### B. Runbook docs (assistant)

3. **`docs/deployment/vercel-demo.md`:** step-by-step for Reem, with a checkbox and an evidence line for each step:
   1. **Eligibility.** The repo is on Reem's personal GitHub account. Hobby use is personal and noncommercial. Settle D08 and record it.
   2. **Supabase demo project.** Confirm it is the demo project and not the isolated test project `hbolsyvtgvhknyfilcmb`. Then:
      * take a backup or export first
      * apply the 4 migrations in order
      * run the seed with synthetic accounts only
      * check that the photo bucket is private
      * turn on leaked-password protection in Auth
   3. **Vercel environment variables (Production):**
      * `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`, both public
      * `SUPABASE_SERVICE_ROLE_KEY`, server-only and needed only by the cron
      * `CRON_SECRET`, random and at least 32 characters
      * None of them are committed.
   4. **Deploy** with `vercel deploy --prod` from a clean checkout of a recorded main SHA. Record the URL, SHA and time.
   5. **Smoke test** (each is pass or fail, with a note):
      * coordinator login, technician login, and the role-denial redirects
      * registry list and detail
      * create a plan, then a manual generation run
      * dispatch assignment
      * technician checklist, photo upload and report
      * the report opens for the coordinator
      * `GET /api/cron/maintenance` with no header and with a wrong secret both return 401
      * the authorized call returns 200 with `inserted/skipped`, and a repeat call gives `inserted: 0`
   6. **Phone test** at 375 px on a real device.
4. **`docs/deployment/rollback.md`:**
   * **App:** in Vercel, promote the previous deployment (Instant Rollback), or run `vercel rollback <url>`. The first deploy has no previous deployment; its rollback is to remove the production alias and fall back to the local demo.
   * **Database:** migrations are forward-only. Before rolling back the app, check schema compatibility. The schema is unchanged since PC-S2-05, so every deploy from c794e8e onward is compatible. Restore only from the pre-migration export, by Reem, after review. Never restore over completed jobs or reports without exporting them first.
   * **Cron:** to disable it quickly, remove `crons` in `vercel.json` and redeploy, or rotate `CRON_SECRET`.
   * **Secret leak:** rotate the service-role key in Supabase and update Vercel.
5. **`docs/RELEASE.md`:** link to the two new docs. Correct "Register one daily cron only after implementing…", which this PR now does.

### C. Human-only steps (Reem, after the PR is reviewed)

Steps 3.1 to 3.6 above. The assistant can't do these: they need account access, secrets, the production deploy, and a real phone.

## Edge cases

* `CRON_SECRET` is unset in Vercel. The route returns 500 "not configured", and Vercel Cron logs a failure. The smoke test catches this.
* The service-role key is missing, but the secret is set. Also 500. The authorized smoke call catches it.
* Two runs overlap, the cron plus a manual run. The advisory lock serializes them (PC-S3-06). The true two-session test is still open.
* The Supabase free project is paused after a week of inactivity. Reem resumes it, then reruns the smoke test before the demo.
* The deployment has no Supabase env vars. Live auth fails closed: a sign-in error, never mock data.

## Acceptance criteria

* [ ] Confirm actual free-plan eligibility and Git owner compatibility before deployment (Reem, step 3.1)
* [ ] Preview uses mock or isolated data; production secrets only in server env; database migrated deliberately (steps 3.2 and 3.3)
* [ ] Daily cron protected with a secret; manual recovery procedure; smoke and rollback documented (A, B, step 3.5)

## Tests (docs/TESTING.md)

* **Unit** (`src/app/api/cron/maintenance/route.test.ts`, using the existing `SchedulerDeps` injection through a mocked fetch and env, so there is no network):
  * happy path: the correct bearer gives 200 and the run result, the RPC is called with the service-role key and `p_plan_id: null`, and `Cache-Control: no-store` is set
  * misuse: no header gives 401, a wrong secret gives 401, and a secret of a different length gives 401 without throwing
  * error: `CRON_SECRET` unset gives 500, the service key unset gives 500, and a database error maps to 500 with the generic message (the key is never echoed)

  `isCronAuthorized` and `mapDatabaseError` are already tested in src/__tests__/scheduler, so these tests stay at the route level and don't repeat them.
* **Integration:** none in CI. There is no database in CI. The authorized and denied cron calls against the deployed demo are covered by smoke step 3.5.
* **E2E:** none new. PC-S3-07 (Tarek) runs the cross-role smoke against this deployment.
* **Config:** a short check that `vercel.json` parses and points at an existing route file, inside the same test file.

## Evidence (Passed / Failed / Not run / Blocked; never claim an unexecuted check)

Affected run, `npx vitest run src/app/api/cron` on 2026-12-15: PASSED (1 file, 5 tests)
Full run before review, `node scripts/ci.mjs` on 2026-12-15: PASSED (lint, typecheck, 23 files / 254 Vitest tests, production build includes `ƒ /api/cron/maintenance`)
`node scripts/harness.mjs check`: OK for PC-S3-08 (7 changed paths)
Deploy, smoke and phone test: NOT RUN. Reem runs them after merge, using docs/deployment/vercel-demo.md.
Playwright E2E: NOT RUN (no UI change; PC-S3-07 covers the cross-role smoke)

## Risk and security review

* **The service-role key in Vercel bypasses RLS.** It is read only in `runCronGeneration` (src/lib/scheduler/service.ts:125), after the constant-time secret check. It is never logged, never `NEXT_PUBLIC_`, and never returned. A route test checks that a 500 response does not echo it.
* **The cron URL is public.** It is protected by the bearer check. Missing or wrong secrets get 401, and the database is never called (tested).
* **Hobby terms.** The demo is noncommercial and uses synthetic data only. Eligibility is step 0 of the runbook, and D08 must be settled.
* **Found while planning: a committed demo password.** `supabase/seed.sql:11` (from PC-S2-01, f60007f) has a real password where `CHANGE-ME` should be. The repo appears readable without signing in, so treat it as public. The runbook forbids using it on the demo. Fixing the file is outside this task's paths and was reported to the lead (Reem).
* **The seed header says "Never run it on the demo/production database."** The demo still needs synthetic accounts. The runbook makes running the seed an explicit, recorded lead decision with a fresh password.
* **The PC-S3-06 two-session concurrency run is still open.** If a cron run and a manual run overlap, the advisory lock serializes them. That lock is proven held until commit, but true overlap hasn't been run yet. Mahdi closes this.

## Developer review guide (the assistant updates this after every run)

Review next:
1. src/app/api/cron/maintenance/route.ts:8: GET only, and it delegates everything to `runCronGeneration`. Check that nothing else is exposed.
2. vercel.json:3: one cron, `0 3 * * *` UTC. Confirm 05:00 or 06:00 Beirut is fine for the demo.
3. docs/deployment/vercel-demo.md §1 Seed: running the synthetic seed on the demo project overrides the seed's own header. Confirm this is your decision.
4. docs/deployment/vercel-demo.md "Known issue": the committed demo password. Decide on the separate fix.
5. docs/deployment/rollback.md §A "First deploy": there is no earlier deployment, so the fallback is to take down the domain and show the local demo.

Developer to fill or decide:
* merge after Rand's PR review
* run the runbook (eligibility, migrations, seed with a new password, leaked-password protection, Vercel env, deploy, smoke, phone test) and fill its evidence lines
* decide on the seed.sql password fix

## Handoff

Status: Review-ready | Files changed: src/app/api/cron/maintenance/route.ts, src/app/api/cron/maintenance/route.test.ts, vercel.json, docs/deployment/vercel-demo.md, docs/deployment/rollback.md, docs/RELEASE.md, this plan, pr.md | Next step: Rand reviews the PR → merge → Reem runs docs/deployment/vercel-demo.md → PC-S3-07 smoke test on the demo URL.
