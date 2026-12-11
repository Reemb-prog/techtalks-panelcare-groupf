# PC-S3-06 handoff (work in progress, December 11)

Owner: Rand. Handed to Mahdi to finish. Reem approved bringing this task back from the backlog (reported by Rand).

## Done and run on the isolated test project (hbolsyvtgvhknyfilcmb), every run rolled back
- `supabase/tests/scheduler_stress.sql`: 2000 synthetic plans. PASSED.
  First run 1485 ms (1689 inserted, 1692 occurrences incl. 3 seeded), repeat 1009 ms (0 inserted),
  after editing 600 plans and pausing 100: 1385 ms (639 inserted, 74 cancelled, 27 conflicts kept),
  revert 1450 ms (0 new rows, cancelled visits reactivated), single plan 2 ms.
  Completed history unchanged (md5), no duplicate plan/date, assigned and in-progress visits untouched.
- `supabase/tests/scheduler_concurrency.sql`: needs two sessions at once. The Supabase MCP runs calls one after the
  other, so true overlap was NOT run. Proven instead: the scheduler holds the exclusive advisory lock
  (key 1536246644) until commit. TODO: run the file in two SQL editor tabs at the same time and record wait_ms.
- `supabase/tests/migration_rehearsal.mjs`: builds one rolled-back statement (backup, drop, replay all 4 migrations,
  compare 337 schema fingerprint lines, restore 68 rows in FK order, checksum, scheduler smoke). PASSED with
  `--compact`: 0 schema differences, 0 checksum mismatches, smoke 4 = 4, total 619 ms.
  Findings: Supabase refuses `session_replication_role` (restore uses `disable trigger user` + FK order instead);
  the Windows checkout has CRLF migrations (the script normalizes to LF).

## Left to do
1. `lead/*` config branch: remove `deferred` from PC-S3-06 in config/work-items.json (sprint S2, startDay 12, prDay 13,
   acceptance "staging" -> "isolated test project") and a CR note in docs/DECISIONS.md. Until merged, the harness
   refuses this task and the PR ownership check fails.
2. Two-tab concurrency run (above).
3. `docs/test-results/scheduler.md` with the numbers above; a small Vitest test in `src/__tests__/scheduler/`
   that the generator includes every migration in order and ends with the rollback raise.
4. `node scripts/ci.mjs`, `worklogs/PC-S3-06/pr.md`, PR with Tarek as reviewer (KAN-33).
