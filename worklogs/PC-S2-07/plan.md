# PC-S2-07: Technician inspection, private photos and service reports (real backend)

Sprint: S2 | Owner: tarek | Reviewer: see authorship note
Jira key: see Jira (PC-S2-07) | PR: not opened (assistant writes it when review-ready) | Review-ready day: December 11, 2026
Plan review: touches private storage and the completion flow. Rand reported on December 11, 2026 that Reem approved the assistant completing the remaining S2 work, and Rand chose "with photos" (the RISK/STRETCH option); not independently verified in Jira.

**Authorship note:** Tarek's task, written by the assistant in Rand Al Yaman's clone at Rand's request. Needs a non-author reviewer, Tarek's agreement as owner, and Reem's approval (storage/security).

## Goal and scope
Real backend for the technician completion flow: checklist template, private photo evidence (register, upload, view), transactional completion with an immutable report snapshot, and report viewing for coordinators and the job's technician. The database pieces (`complete_job`, RLS, storage bucket and policies, photo guard) already exist from PC-S2-01; no migration.

## Allowed paths (plus two added by `lead/config-pc-s2-07-routes`)
src/app/api/inspections/, src/app/api/reports/, src/lib/services/inspections/, src/lib/services/reports/, src/__tests__/inspections/, src/features/technician/, src/lib/adapters/inspections/, src/app/technician/, src/app/(dashboard)/reports/; pending config PR: src/app/api/photos/, src/app/api/checklist-template/.

## Design
- Photos go straight from the browser to private storage, never through our server, because Vercel functions accept at most 4.5 MB of body and photos may be 5 MB:
  1. `POST /api/photos` (contract): Zod-validated metadata; the row is inserted with the technician's token. RLS requires the caller's own open job; the trigger caps 10 photos per job. Path `<jobId>/<photoId>.<ext>` is generated on the server and never returned.
  2. `POST /api/inspections/photos/:id/upload` (new, in this task's folder): a one-time signed upload URL for exactly that photo's path, created with the technician's token, so storage's insert policy applies again.
  3. The browser PUTs the file. The private bucket enforces 5 MB and JPEG/PNG/WebP.
  4. `POST /api/jobs/:id/complete`: before calling `complete_job`, checks every photo object exists in storage. A failed upload is retried with step 2 for the same photo; no duplicate photo rows.
- Completion: validates answers against the latest template, builds the `ReportSnapshot` on the server (customer, site, system, active components, technician, checklist lines, photos, typed confirmation), then calls `public.complete_job` (one transaction, idempotent on `idempotencyKey`: same key → same report 200; another key → 409).
- Reports: `GET /api/reports/:id` (RLS: coordinator or the job's technician, else 404). Photos: `GET /api/reports/:id/photos/:photoId` re-checks the report, then 302-redirects to a 60-second signed URL created with the caller's token, `no-store` and `no-referrer`.
- Browser: `src/lib/services/inspections/client.ts` holds the real `InspectionsAdapter` and a resumable uploader. `use-inspection-submission` uses real uploads only when the inspections adapter is the real one; the report screen shows photo images in that case.

## Not in this PR (with owner)
- `src/app/api/jobs/[id]/complete/route.ts`: 3-line wrapper in PC-S2-06's folder (`src/app/api/jobs/`):
  ```ts
  import { completeJob } from "../../../../../lib/services/inspections/service";
  import { toResponse } from "../../../../../lib/services/inspections/supabase";
  export const dynamic = "force-dynamic";
  export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
    return toResponse(await completeJob(request, (await context.params).id));
  }
  ```
- Switching `adapters.inspections` and `adapters.dispatch` to the real adapters in `src/components/layout/adapters-provider.tsx` (PC-S2-02's file), once PC-S2-06's jobs API exists. Switching inspections alone would break the flow, because the job list would still be mock data.
- Orphaned storage objects (upload succeeded but the visit was never completed) are private and harmless; a cleanup job is a follow-up once D07 retention is decided.
- Phone-viewport E2E: needs real accounts and the jobs API (PC-S3-07).

## Tests
- `src/__tests__/inspections/inspections.test.ts`, 19 tests with a mocked Supabase boundary: template (signed-in, anonymous 401); register (own open job, private path not returned, coordinator 403, other technician 404, closed job 409, 11th photo 409, bad type/size/empty 400 without DB call); signed upload (happy path with the caller's token, other technician 404, submitted photo 409, storage refusal 403, already uploaded 409, bad id 404, route 401); completion (server snapshot contents, photos not uploaded → 400, unknown photo → 400, missing/out-of-range/unknown answers → 400 without RPC, stale checklist 409, bad confirmation 400, coordinator 403, other technician 404, replay same key 200 / other key 409, outage 500 without DB text); reports (readable, hidden → 404, 60-second signed URL only for photos in the report, 302 no-store); browser uploader (resumes upload without re-registering; already-uploaded treated as done).
- Existing technician tests (15) still pass.
- Real database and storage policies on the isolated test project `hbolsyvtgvhknyfilcmb`, impersonating each role inside one transaction that was rolled back:
  - assigned technician: registers a photo and uploads the object, lists it, completes; the same key returns the same report; another key → PT409; a photo after completion → 42501; reads their report
  - other technician: register 42501, upload 42501, sees 0 objects, 0 photos, complete → PT404, reads 0 reports
  - coordinator: reads the report and the photo object
  - job ended `completed`; all changes rolled back
- Not run: HTTP upload/sign/list calls with a real technician session (seeded password not in repo), and phone-viewport E2E.

## Evidence
`npx vitest run src/__tests__/inspections src/features/technician`: PASS, 34 tests.
`node scripts/ci.mjs`, December 11, Windows 11: PASS (lint, typecheck, 17 files / 184 tests, build).
`node scripts/harness.mjs check` (CI=1, clone set to `rand`): FAILS on main's config only for `src/app/api/photos/route.ts` and `src/app/api/checklist-template/route.ts`; passes with the config from `lead/config-pc-s2-07-routes`. Merge that config PR first.

## Developer review guide
Review next:
- `src/lib/services/inspections/service.ts:65`: photo registration, server-generated private path, own open job.
- `src/lib/services/inspections/service.ts:104`: signed upload URL scope and the "already uploaded" case.
- `src/lib/services/inspections/service.ts:177`: completion blocked until every photo reached storage.
- `src/lib/services/inspections/service.ts:160`: snapshot built on the server; replays left to the database.
- `src/lib/services/reports/service.ts:23`: photo access re-checked through the report; 60-second signed URL.
Developer to fill or decide: merge order (config PR first); reviewer; Tarek's agreement; D07 photo retention before real customer photos; who adds the complete route (PC-S2-06) and the provider switch.

## Handoff
Status: #30 merged. Follow-up (December 11): technician screens switched to real data (`src/features/technician/data-adapters.ts`; job list, job details, start, checklist, submission and report use the real dispatch and inspections adapters when Supabase is configured); "demo" wording removed from the session-expired and permission messages. | Next: real two-role check on a phone (PC-S3-07).
