# Demo rollback and recovery (PC-S3-08)

**Who:** Reem. Every action here is manual and done on purpose. None of it runs from a script or an assistant prompt.
**Rule:** completed jobs and service reports must never be lost. Export before you change any data.

## Which rollback do I need?

| Symptom | Do this |
| --- | --- |
| The new deploy is broken (errors, a broken screen) and the database is fine | **A. App rollback** |
| The cron misbehaves (duplicates, errors in every run) | **C. Stop the cron**, then investigate. Turn it back on only after a fix. |
| A secret leaked (in chat, a commit, a screenshot or a log) | **D. Rotate secrets** right away |
| Data is wrong or a migration failed partway | **B. Database recovery** (slow, and needs review) |

## A. App rollback (minutes, no data change)

1. Vercel → the project → Deployments: open the last deployment that passed the smoke test, then choose **Promote to Production** (Instant Rollback). From the CLI, run `vercel rollback <that-deployment-url>`.
2. Check: sign in as the coordinator and as the technician, and run smoke check 9 (cron without a secret gives 401).
3. Record the old and new deployment URL, the SHA, the time and the reason in Jira KAN-30.

**First deploy:** there is no earlier deployment to promote. Instead, remove the production domain from the project (or pause the project), and show the local demo (`npm run dev` against the same Supabase project).

**Schema compatibility:** the app and schema are compatible from c794e8e onward, because the 4 migrations have not changed since PC-S2-05. Before you promote a deployment built **before** a later migration, check that the migration did not remove or rename anything that the older code reads. If it did, an app rollback alone will break. Use B.

## B. Database recovery (needs review, done by Reem)

Migrations are forward-only. There are no down migrations.

1. **Stop writes.** Turn off the cron (C) and tell the team not to use the demo.
2. **Export now,** even if the data is wrong. Export every table, especially `jobs`, `inspections`, `service_reports` and storage objects, and keep the file outside the repo.
3. Choose one:
   - **Fix forward (preferred).** Write a new migration that corrects the problem. Rehearse it on the isolated test project with `supabase/tests/migration_rehearsal.mjs` (PC-S3-06). Get it reviewed, then apply it.
   - **Restore.** Restore the pre-migration backup from step 1 of [vercel-demo.md](vercel-demo.md). Then re-enter any completed jobs or reports created after that backup, using the export from step 2. Restore in foreign-key order. The rehearsal script shows the order.
4. Rerun the smoke test (vercel-demo.md §4), turn the cron back on, and record what happened in Jira KAN-30.

Never run `supabase/reset_test_data.sql` or any `drop` on the demo project from a prompt or a script suggestion.

## C. Stop or pause the cron

Use whichever is fastest:

- Rotate `CRON_SECRET` in Vercel and redeploy. Scheduled calls then get 401 and change nothing.
- Remove the `crons` entry from `vercel.json`, merge, and redeploy.
- Vercel → Settings → Cron Jobs → disable it, if your plan offers the toggle.

A missed day is harmless. The next run, or a coordinator clicking **Generate visits for all plans** on the maintenance screen, fills the 90-day window without duplicates.

## D. Rotate secrets

| Secret | Rotate in | Then |
| --- | --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Settings → API (roll the JWT secret or service key) | Update it in Vercel and redeploy. The anon key may change too: update `NEXT_PUBLIC_SUPABASE_ANON_KEY`. |
| `CRON_SECRET` | Generate a new one (see vercel-demo.md §2) | Update it in Vercel and redeploy |
| Demo account password | Supabase → Authentication → Users → each demo user | Tell the team through a private channel |

After rotating, run smoke checks 1, 2, 9 and 11.
