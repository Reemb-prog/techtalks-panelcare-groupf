# Lead session handoff

Updated: 2026-12-15 by Reem (lead) with Claude.
Repository: GitHub Reemb-prog/techtalks-panelcare-groupf. Jira: project KAN.
Main: c794e8e. All S1 and S2 build items are merged (PRs #26–#36). Lead branch: lead/config (governance, docs, config only; never app code under src/).

Active lead tasks: PC-S3-08 demo deployment (KAN-30) and PC-S3-09 release signoff (KAN-31). Both are To Do with no branch. S2 ended Dec 13, so these are past due.

Open decisions:
* D02 provider (Proposed, but Supabase and Vercel are what was built)
* D06 Tarek concurrence
* D07 image storage policy (Needs review; private photo storage is already merged)
* D08 hosting terms (Conditional, must be settled before deploy)
* D10 PR approval policy (Proposed)
* New: a new deadline or acceptance of a partial release (a change to D03)

Blockers: PC-S3-07 and PC-S3-09 wait on the demo deploy (PC-S3-08). That deploy waits on human-only steps.

Notes for the next session:
* PC-S3-08 human steps:
  * apply the 4 migrations in `supabase/migrations/` to the demo Supabase project (not the isolated test project hbolsyvtgvhknyfilcmb)
  * add the Supabase URL and keys in Vercel
  * turn on leaked-password protection in Supabase Auth
  * write down the rollback, then run the phone test
* PC-S3-06: CR-02 un-defers it. Mahdi finishes it on `s2/mahdi/pc-s3-06`; the list of what is left is in `worklogs/PC-S3-06/plan.md`.
* seed.sql password: by lead decision it is now the public throwaway `password1234` (lead PR). Seeding only inserts missing users, so existing accounts on hbolsyvtgvhknyfilcmb keep their old password until they are changed in Supabase Auth. For the Vercel demo, the runbook still says to type a different password in the SQL editor. If you would rather use password1234 there too, record that decision in the runbook's evidence line.
* PC-S3-08 is on `s2/reem/pc-s3-08` (cron route, vercel.json, runbooks). It is review-ready with Rand as reviewer. After merge, Reem runs docs/deployment/vercel-demo.md.
* Jira is stale. Move KAN-22, 23, 25, 26 and 28 to Done (merged). Rename KAN-33, drop "(DEFERRED)", put it in sprint 2 and assign it to Mahdi.
* `origin/s2/rand/pc-s2-01` has one unmerged commit (5ab4da3, PR description text only). It is safe to delete with the branch.
* Dependencies deferred since Nov 22 (Vitest 4, Next 16): decide whether they need revisiting before the public demo.
* Next human action: review and merge the lead PR from lead/config.
