# Vercel demo deployment runbook (PC-S3-08)

**Who:** Reem only, from her own Vercel and Supabase accounts (docs/HOSTING_COSTS.md).
**What:** one noncommercial demo, with synthetic data, on Vercel Hobby and a Supabase free project. No staging environment (CR-01).
**Rule:** do the steps in order. For each one, tick the box and fill the evidence line. Never claim a step you did not do (RELEASE.md step 5). If a step fails, stop and record it. Rollback is in [rollback.md](rollback.md).

## 0. Before you start

- [ ] **Eligibility (D08).** The demo is personal and noncommercial, for TechTalks, which is what Vercel Hobby allows. The GitHub repo is under Reem's personal account, and the Vercel project is under Reem's Hobby account. If either is false, **do not deploy**. Show the local demo and ask for a hosting decision.
  Evidence: `[date, who confirmed, D08 status updated to …]`
- [ ] **Code to deploy.** It is main at a recorded SHA, `node scripts/ci.mjs` passed on it, and nothing is uncommitted.
  Evidence: `SHA: …   ci.mjs: PASS at …`
- [ ] **Demo password.** Pick a **new** password of at least 12 characters for the demo accounts, and keep it outside the repo. Never use the value written in `supabase/seed.sql` (see "Known issue" below).

## 1. Supabase demo project

Use the **demo** project, never the isolated test project `hbolsyvtgvhknyfilcmb`.

- [ ] **Project.** Name and region recorded. Free plan. Nothing else lives in it.
  Evidence: `project ref: …   region: …`
- [ ] **Backup first.** If the project already has data, export it (Database → Backups, or an SQL export of every table) and keep the file outside the repo. A new, empty project needs no backup: write "empty".
  Evidence: `backup: … / empty`
- [ ] **Migrations, in this order, each in the SQL editor:**
  1. `supabase/migrations/20261204101518_core_schema.sql`
  2. `supabase/migrations/20261204101542_rls_and_storage.sql`
  3. `supabase/migrations/20261204101603_functions.sql`
  4. `supabase/migrations/20261211095330_scheduler.sql`

  Each must finish without errors. PC-S3-06 rehearsed this replay with 0 schema differences.
  Evidence: `applied at …, errors: none`
- [ ] **Seed (synthetic only).** `supabase/seed.sql` is written for the isolated test project. Running it here is a lead decision: record it below. In the editor, **replace the password on line 11 with the new demo password from step 0 before running**. Don't save that change to the repo. Every record in the seed is invented (example.com emails, fictional names).
  Evidence: `lead decision: …   seeded at …`
- [ ] **Storage.** The `inspection-photos` bucket shows **Private**.
- [ ] **Auth settings:**
  - turn on **leaked-password protection** (Authentication → Policies, or Settings → Password security)
  - leave public sign-ups **off**. Accounts come only from the seed.
  - set the Site URL to the Vercel production URL after step 3
  Evidence: `leaked-password protection: ON   sign-ups: OFF   site URL: …`

## 2. Vercel project and environment

- [ ] Import the GitHub repo into Reem's Hobby account. Framework: Next.js. Build command: default.
- [ ] Add these environment variables for **Production** only. Never commit their values, and never paste them into chat, Jira or a PR.

  | Name | Where it comes from | Exposure |
  | --- | --- | --- |
  | `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Settings → API | public |
  | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase → Settings → API (anon/publishable) | public |
  | `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Settings → API (service role) | **server only**. The daily cron is its only user. Never prefix it with `NEXT_PUBLIC_`. |
  | `CRON_SECRET` | generate one: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` | **server only** |

## 3. Deploy

- [ ] From a clean checkout of the recorded SHA, run `vercel deploy --prod`. You can also deploy that commit from the Vercel dashboard.
  Evidence: `URL: …   deployment id: …   SHA: …   at …`
- [ ] Vercel → Settings → Cron Jobs lists `/api/cron/maintenance`, daily at `0 3 * * *` (03:00 UTC). Hobby only promises the hour, not the exact minute.

## 4. Smoke test on the production URL

Record Pass, Fail or Not run with a short note for each. Use the demo accounts from the seed (Maya as coordinator, a technician account).

| # | Check | Result |
| --- | --- | --- |
| 1 | Coordinator signs in and lands on the dashboard | |
| 2 | Technician signs in and lands on their jobs | |
| 3 | Technician opening a coordinator URL (`/customers`) is redirected or denied. A signed-out visit to `/jobs` goes to `/login`. | |
| 4 | Registry: customer list → site → system → component detail | |
| 5 | Create a maintenance plan, then run a manual generation: visits appear | |
| 6 | Dispatch: assign a generated visit to the technician | |
| 7 | Technician: open the job, complete the checklist, upload a photo, submit the report | |
| 8 | Coordinator opens that report. Signed out, the photo URL is not readable. | |
| 9 | `curl -i https://<url>/api/cron/maintenance` → **401** | |
| 10 | `curl -i -H "Authorization: Bearer wrong" https://<url>/api/cron/maintenance` → **401** | |
| 11 | `curl -i -H "Authorization: Bearer $CRON_SECRET" https://<url>/api/cron/maintenance` → **200** with `inserted`/`skipped` | |
| 12 | Run #11 again → **200** with `inserted: 0` (idempotent) | |
| 13 | The next day, the Vercel cron log shows one 200 run | |

For #11 and #12, set `CRON_SECRET` in your shell from your password manager. Don't type it into a file.

## 5. Phone test

- [ ] On a real phone, at about 375 px: technician sign-in, a job, the checklist, a photo from the camera, and the report. Note the device and browser.
  Evidence: `device/browser: …   result: …`

## 6. Record

- [ ] Fill the evidence lines above, commit this file on the PC-S3-08 branch (or on PC-S3-09 if this one is merged), and link it from the PC-S3-09 release signoff.
- [ ] Jira KAN-30: add a comment with the URL, SHA, smoke result, and anything that failed or was not run.

## Known issue: committed demo password

`supabase/seed.sql` line 11 has a real demo password where the header asks for `CHANGE-ME`. It came in with PC-S2-01 (f60007f). Anyone who can read the repo can read it, so treat it as public:

- Never use it on the demo.
- If any project was seeded with it and is reachable, change those accounts' passwords.
- Restoring `CHANGE-ME` in the file is a separate lead-owned fix. It is outside PC-S3-08's paths.

## Daily and before-demo checks

- The cron ran (Vercel → Cron Jobs log), or the coordinator ran a manual generation.
- The Supabase free project is not paused: free projects pause after about a week without activity. If it is paused, resume it and rerun smoke checks 1, 2 and 11 before showing the demo.
