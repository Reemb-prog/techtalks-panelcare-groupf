# feat(PC-S2-03): add persistent registry APIs and live adapter

Local task ID: PC-S2-03  
Actual Jira issue: [KAN-24](https://techtalks-panelcare.atlassian.net/browse/KAN-24)  
Sprint / member / reviewer: S2 / Mahdi Dagher / Rand Al Yaman  
Target main | Review-ready day: D7

## User outcome and boundary

Registry customers, sites, systems and components can use the frozen PanelCare REST contract against Supabase. The server validates inputs, derives the caller and role from the authenticated bearer/cookie session, honors RLS, maps database rows to camelCase DTOs, supports pagination/search, and preserves component replacement history. The existing responsive registry screens select the API adapter when Supabase/API mode is configured and retain the mock adapter otherwise.

Intentionally not changed: the frozen contracts, migrations/schema/RLS, auth provider, shared layout/provider, maintenance/dispatch/inspection APIs, or image assets.

## Approved plan and dependencies

Plan: `worklogs/PC-S2-03/plan.md` (self-approved under D11 because this is an implementation against the frozen contract/schema). Dependency PC-S2-01 is merged on `main` (`a9d208b`).

## Test evidence

Tests added cover the route/service boundary with a mocked Supabase REST response:

* Unit/integration: customer DTO/count mapping, invalid-input no-write behavior, server-derived technician denial, cross-system replacement rejection, and duplicate-serial conflict mapping in `src/__tests__/registry/service.test.ts` (5 passed).
* E2E: existing registry coverage was selected by the harness but Chromium is unavailable in this environment, so browser tests are **Blocked**, not claimed as passed.
* Real Supabase/RLS: **Not run**; no isolated credentials were available. Rand must run the API against the isolated Supabase project before merge.

Commands and results:

* `node scripts/harness.mjs check` — passed.
* `node scripts/harness.mjs test` — related Vitest passed; Playwright blocked because the Chromium executable is not installed.
* `node scripts/ci.mjs` — passed: harness validation, lint, typecheck, 172 Vitest tests and production build.

Manual responsive/keyboard checks at 375/768/1440 and screenshots: **[FILL: run in a browser and record outcomes before merge]**.

## Edge cases and rollback

Validation errors return field-level 400 envelopes before any database call. Technician writes return 403 from the server-derived profile role. Missing/out-of-scope records map to 404; duplicate serials and invalid replacements map to 409/400 safely; upstream failures map to safe 500 messages. The existing UI shows loading, empty, denied, error and retry states.

Rollback is a normal revert of this branch; no migrations or data shape changes are included.

## Where to look first

* `src/lib/services/registry/service.ts:43-96` — identity, profile role and error mapping.
* `src/lib/services/registry/service.ts:149-224` — create/list/detail handlers, FK checks, serial conflicts and replacement history.
* `src/lib/services/registry/api-adapter.ts:1-42` — browser API adapter and cookie credentials.
* `src/features/registry/registry-screen.tsx:16-20,61-85` — API-mode selection and user-visible states.

## Human reviewer

Reviewer: Rand Al Yaman (non-author).  
Result and follow-up: **[FILL: reviewer outcome, isolated Supabase evidence, and any requested fixes]**.

Checklist:

* [x] Plan written before code (D11 routine self-approval)
* [x] Work within allowed paths and acceptance tests
* [x] Tests added for behavior changes
* [x] Automated checks passed or explicitly marked blocked
* [x] No secrets/PII/unlicensed imagery
* [ ] Jira linked, reviewer requested, evidence captured
* [ ] Rebase/retest after main changed
