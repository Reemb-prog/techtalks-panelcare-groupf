# feat(PC-S2-07): real inspection completion, private photo uploads and service reports

Local task ID: PC-S2-07
Actual Jira issue key and URL: **[FILL: Jira key and URL for PC-S2-07]**
Sprint / member / reviewer: S2 / Tarek (owner; code written by the assistant in Rand Al Yaman's clone at Rand's request) / **[FILL: non-author reviewer]**
Target main | Review-ready day: December 11, 2026 | **Merge `lead/config-pc-s2-07-routes` first** (gives this task the `/api/photos` and `/api/checklist-template` folders)

## User outcome and boundary

- **Photos stay private and never pass through our server** (Vercel's 4.5 MB body limit is below the 5 MB photo limit):
  1. `POST /api/photos` registers the photo on the technician's own open job (at most 10 per job). The private path is made on the server and never returned.
  2. `POST /api/inspections/photos/:id/upload` returns a one-time signed upload URL for exactly that photo.
  3. The browser uploads straight to the private bucket, which enforces 5 MB and JPEG/PNG/WebP.
- **Completion** (`completeJob`, served at `POST /api/jobs/:id/complete`): checks every photo reached storage, validates answers against the latest checklist, builds the report snapshot on the server, then calls `complete_job` (one transaction, one report per job, idempotent).
- **Reports:** `GET /api/reports/:id` for coordinators and the job's technician (else 404). Photos open through `GET /api/reports/:id/photos/:photoId`, which re-checks access and redirects to a 60-second signed URL.
- **Screens:** the technician submission uses real uploads, with resumable retry, when the real inspections adapter is active; the report page then shows the photos.

Not in this PR:
- `src/app/api/jobs/[id]/complete/route.ts`: a 3-line wrapper in PC-S2-06's folder. The code is in the worklog.
- Switching the provider to the real inspections and dispatch adapters (needs PC-S2-06's jobs API).
- Cleanup of uploaded-but-never-submitted files (private; follow-up after D07 retention).
- Phone-viewport E2E (PC-S3-07).

## Approved plan and dependencies

- Plan: `worklogs/PC-S2-07/plan.md`. Approval as reported by Rand on December 11 (Reem approved the assistant finishing S2; Rand chose photo upload over shipping without photos). Not verified in Jira.
- Contract: unchanged types. One additive endpoint, `POST /api/inspections/photos/:id/upload`, inside this task's folder: **[FILL: Reem confirms the additive upload endpoint, or asks for it in docs/CONTRACTS.md]**
- Merged dependency: PC-S2-01 (#26). No migration: `complete_job`, RLS, the private bucket and its policies already exist.

## Test evidence (do not claim unexecuted checks)

* Unit and integration (mocked Supabase), `src/__tests__/inspections/inspections.test.ts`, 19 tests: template; registration (own open job, path never returned, coordinator 403, other technician 404, closed job 409, 11th photo 409, bad type/size/empty 400); signed upload (caller's token used, other technician 404, submitted 409, storage refusal 403, already uploaded 409); completion (snapshot contents, photo not uploaded 400, unknown photo 400, answer validation without calling the RPC, stale checklist 409, coordinator 403, other technician 404, replay 200, other key 409, outage 500 without database text); reports (hidden 404, signed URL only for the report's photos, 302 no-store); browser uploader (retry re-uploads without registering twice).
* Existing technician tests: 15, still passing.
* Real database and storage policies, test project `hbolsyvtgvhknyfilcmb`, each role impersonated in one rolled-back transaction: the assigned technician registers, uploads, completes, gets the same report on replay, gets PT409 for another key and 42501 for a photo after completion; another technician is refused registering (42501), uploading (42501) and completing (PT404) and sees no photo, object or report; the coordinator reads the report and the object.
* Not run: HTTP storage calls with a real technician session (the seeded password is not in the repository); phone-viewport E2E.

Commands: `node scripts/ci.mjs` on Windows 11, December 11: PASS (lint, typecheck, Vitest 17 files / 184 tests, build). `node scripts/harness.mjs check`: passes with the config from `lead/config-pc-s2-07-routes`; on main's config it flags only `src/app/api/photos/route.ts` and `src/app/api/checklist-template/route.ts`.

Manual checks: **[FILL: after the provider switch, a technician uploads two photos and completes on a 375 px phone; the coordinator opens the report and sees the photos]**

Security/privacy:
- Every call uses the caller's own token; no service key. RLS and storage policies decide access, and the handlers check role and ownership first.
- Storage paths never leave the server; viewing uses 60-second signed URLs behind an access re-check, with `no-store` and `no-referrer`.
- Photo type is checked from the declared MIME type (metadata and bucket), not by reading the file's bytes.
- D07 (photo retention and consent) is still open: synthetic photos only until Reem decides.

## Edge cases and rollback

- Covered: repeat click and replay (idempotent), network loss during upload (retry resumes), upload succeeded but response lost ("already uploaded" accepted), photo never uploaded (completion refused with a per-photo message), 11th photo, wrong technician, closed job, changed checklist, database down.
- Rollback: revert the PR. No data or schema changes.

## Where to look first

- `src/lib/services/inspections/service.ts:65`: registration, server-made private path, own open job.
- `src/lib/services/inspections/service.ts:104`: signed upload URL scope.
- `src/lib/services/inspections/service.ts:177`: completion waits for every photo in storage.
- `src/lib/services/inspections/service.ts:160`: snapshot built on the server; replays decided by the database.
- `src/lib/services/reports/service.ts:23`: photo access via the report; 60-second signed URL.

## Human reviewer

Reviewer name (must not be author): **[FILL: reviewer]**; owner: Tarek; security approval: Reem W. Basho
Result and follow-up: **[FILL: review result]**

Checklist:

* [x] Plan written before code (human-approved if decision-level, per D11)
* [ ] Work within allowed paths and acceptance tests (after the config PR merges)
* [x] Tests added for every behavior change (happy/misuse/error where relevant), without duplicate or snapshot-heavy tests
* [x] Actual checks passed or explicitly marked Blocked
* [x] No secrets/PII/unlicensed imagery
* [ ] Jira linked, reviewer requested, evidence captured
* [ ] Rebase/retest after main changed

🤖 Generated with [Claude Code](https://claude.com/claude-code)
