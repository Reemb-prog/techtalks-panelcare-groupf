# test(PC-S3-06): scheduler stress test, concurrency check and migration rehearsal

Local task ID: PC-S3-06
Actual Jira issue key and URL: KAN-33, https://techtalks-panelcare.atlassian.net/browse/KAN-33
Sprint / member / reviewer: S2 (brought back from the backlog with Reem's approval, as reported by Rand) / Rand Al Yaman, finished by Mahdi Dagher / Tarek
Target main | Review-ready day: December 13, 2026 | **Merge the `lead/*` config PR that un-defers PC-S3-06 first**, otherwise the ownership check fails

## User outcome and boundary

No app behaviour changes. This PR adds evidence that the scheduler and the migrations are safe to take to the demo database:

- **Stress test** (`supabase/tests/scheduler_stress.sql`): 2,000 synthetic plans (intervals 1/2/3/6/12 months, month-end anchors). It checks:
  - every occurrence has exactly one visit
  - a repeat run changes nothing
  - after editing 600 plans and pausing 100: completed history unchanged (checksum), assigned and in-progress visits kept and reported, paused plans untouched
  - reverting the edits reactivates instead of duplicating
  - timings for each run
- **Concurrency check** (`supabase/tests/scheduler_concurrency.sql`): the same script started in two sessions at once; the second must wait for the first.
- **Migration rehearsal** (`supabase/tests/migration_rehearsal.mjs`): generates one statement that:
  1. fingerprints the live schema (337 lines: columns, constraints, indexes, RLS, policies, function grants and bodies, triggers including the auth sign-up trigger, enums, the storage bucket)
  2. exports every table (checksum per table)
  3. drops everything the migrations own and replays all migrations from scratch
  4. compares the schema, restores the data in foreign-key order and compares checksums
  5. runs the scheduler as a smoke test
- Every script is one statement that always ends with an exception, so nothing is ever kept, whatever client runs it.

Acceptance criteria:
- "No duplicates or corrupt completed history; capture timings and SQL evidence": covered.
- "Rehearse database backup/export and migration": covered on the isolated test project instead of staging, which CR-01 dropped.

Not in this PR:
- Applying the migrations to the demo database (Reem, PC-S3-08).
- A `pg_dump` export: no CLI or database password is available here. The rehearsal uses an SQL export instead.

## Approved plan and dependencies

- Plan and handoff: `worklogs/PC-S3-06/plan.md`. Brought back from the backlog with Reem's approval as reported by Rand on December 11; not verified in Jira. Recorded in **[FILL: link to the lead config PR and the DECISIONS.md note]**.
- Merged dependencies: PC-S2-01 (#26), PC-S2-05 (#33), PC-S2-06 (#28, #34).
- No contract, schema or app code changes.

## Test evidence (do not claim unexecuted checks)

Tests added (docs/TESTING.md), per layer and paths covered (happy / misuse / error):

* Unit: **[FILL: Vitest test in src/__tests__/scheduler/ that the rehearsal generator includes every migration in order, normalizes CRLF and ends with the rollback raise]**
* Integration (real database, isolated test project `hbolsyvtgvhknyfilcmb`, every run rolled back):
  * Stress, 2,000 plans: PASSED.

    | Step | Time | Result |
    | --- | --- | --- |
    | First run | 1,485 ms | 1,689 inserted of 1,692 occurrences (3 already seeded) |
    | Repeat | 1,009 ms | 0 inserted |
    | After editing 600 plans and pausing 100 | 1,385 ms | 639 inserted, 74 cancelled, 27 conflicts kept |
    | Revert | 1,450 ms | 0 new rows |
    | Single plan | 2 ms | |

  * Migration rehearsal (`--compact`): PASSED in 619 ms.
    * The 4 migrations replayed in 320 / 14 / 1 / 2 ms.
    * 0 schema differences across 337 fingerprint lines.
    * 13 tables and 68 rows restored, 0 checksum mismatches.
    * The scheduler smoke run inserted 4 before and 4 after.
  * Lock check: the scheduler holds its exclusive advisory lock (key 1536246644) until the transaction ends.
  * After all runs the test project still had 5 plans, 9 visits and 0 scheduler runs.
* E2E: none (no UI).
* Test exemption, if any, and why:
  * The two-session concurrency run needs two live sessions at once. The Supabase connection used so far runs calls one after another (the two attempts started 6 s apart).
  * **[FILL: result of running scheduler_concurrency.sql in two SQL editor tabs at once: wait_and_generate_ms of each session]**

Commands, environment and exact result for lint / TypeScript / tests / build (full `node scripts/ci.mjs` run):
**[FILL: `node scripts/ci.mjs` result on this branch (not yet run)]**. `node scripts/harness.mjs check`: **[FILL: result after the config PR is merged]**

Manual desktop/mobile or Impeccable critique output and screenshots for UI: not applicable, no UI change.

Real API/DB/RLS/storage/scheduler tests for backend, when applicable: see the Integration results above.

Security/privacy review and image manifest entries, if applicable:
- Synthetic data only; no secrets.
- The scripts refuse to run unless the database has the 5 seeded plans of the test project. Each script says "isolated test project only" at the top.
- They are safe even if misused (always rolled back), but take strong locks, so never run them on the demo database.
- No images.

## Edge cases and rollback

Empty/loading/error/denied/retry/concurrency:
- Covered: month-end anchors, repeated runs, plan edits and reverts, paused plans, completed, assigned and in-progress visits.
- Concurrent runs: covered by the lock check, plus the two-tab run above.
- Rehearsal findings:
  - Supabase refuses `session_replication_role` (permission denied), so the restore uses `disable trigger user` plus foreign-key order. The demo restore plan must do the same.
  - The Windows checkout stores migrations with CRLF line endings; the generator normalizes them to LF.

Migration or rollback impact: none. Test files only; revert the PR to remove them.

## Where to look first

- `supabase/tests/scheduler_stress.sql:84`: the real-life state and plan edits (what counts as "kept" versus "cancelled").
- `supabase/tests/scheduler_stress.sql:143`: revert check (no duplicates, completed history unchanged).
- `supabase/tests/migration_rehearsal.mjs:142`: what the drop step removes (public tables, functions, types, the private schema, and through it the storage policies and the auth trigger).
- `supabase/tests/migration_rehearsal.mjs:200`: restore without `session_replication_role` (triggers off per table, foreign-key order).
- `supabase/tests/scheduler_concurrency.sql:22`: the 4-second hold that makes the second session wait.

## Human reviewer

Reviewer name (must not be author): Tarek
Result and follow-up: **[FILL: Tarek's review result]**

Checklist:

* [x] Plan written before code (human-approved if decision-level, per D11)
* [ ] Work within allowed paths and acceptance tests (after the config PR merges)
* [ ] Tests added for every behavior change (happy/misuse/error where relevant), without duplicate or snapshot-heavy tests
* [ ] Actual checks passed or explicitly marked Blocked
* [x] No secrets/PII/unlicensed imagery
* [ ] Jira linked, reviewer requested, evidence captured
* [ ] Rebase/retest after main changed
