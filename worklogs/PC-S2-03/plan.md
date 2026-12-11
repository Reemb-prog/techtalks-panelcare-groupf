# PC-S2-03: Registry CRUD APIs, validation and live registry screens

Sprint: S2 | Owner: mahdi | Reviewer: rand
Jira key: KAN-24 | PR: not opened (assistant writes it when review-ready) | Planned start D3, review-ready day: D7
Plan review: Self-approved under D11 (implementation uses the frozen contract/schema; no contract, migration, auth-role, or shared-file changes) | Approver: Mahdi Dagher | Date: 2026-12-10

## Goal and scope
Registry CRUD APIs, validation and live registry screens

## Dependencies to confirm merged
PC-S2-01

Absorbs original items: PC-S3-02

## Allowed paths
* src/app/api/customers/
* src/app/api/sites/
* src/app/api/systems/
* src/app/api/components/
* src/lib/services/registry/
* src/__tests__/registry/
* src/features/registry/
* src/lib/adapters/registry/
* src/app/(dashboard)/customers/
* src/app/(dashboard)/systems/

## Implementation plan (complete and review BEFORE coding)

1. Add a small server-side Supabase REST service under `src/lib/services/registry/` that reads the caller's bearer token, maps snake_case rows to the frozen registry DTOs, validates every request with the existing Zod schemas, applies coordinator/technician scope, and translates PostgREST errors to the contract error envelope.
2. Add route handlers under the four allowed API areas. List/detail/create routes cover customers, sites, systems and components, including pagination, search, FK checks, case-insensitive serial conflicts and replacement history. No route accepts a client role or service-role secret.
3. Add a fetch-based registry API adapter and make the registry feature select it when a configured API endpoint is available, while preserving the mock adapter for local/demo mode. Keep loading, empty, validation, denied, not-found and retry states visible; retain the existing responsive sections at 375/768/1440px.
4. Add focused route/service tests for happy persistence shapes, invalid input, duplicate/cross-object replacement, unauthorized access, pagination and safe upstream failure mapping. Run the affected harness tests, then full CI before review.

## Acceptance criteria
* [ ] Customer/site/system/component records persist with FK and validated input
* [ ] Reject cross-object tampering, invalid serial and unauthorized technician writes
* [ ] Replacement keeps historical component records; pagination and errors contract-compatible
* [ ] Create and reload customer/site/system/components from persistent database
* [ ] Warranty and replacement records render correctly on mobile and desktop
* [ ] Live validation, loading and denied-request states replace mock-only messages
* [ ] Early start (D3 until PC-S2-01 merges): build handlers, validation and unit tests against the frozen PC-S1-03 contract and the D2 schema freeze (docs/data/schema-freeze.md); run DB-backed integration tests only after PC-S2-01 merges

## Tests (docs/TESTING.md: lowest layer that catches the bug; happy, misuse and error paths)
Task test hint: API integration tests on isolated Supabase and negative cases; Registry integration Playwright and screenshot regression
* Unit: registry service mappers, query parsing and PostgREST error mapping; happy, FK/serial/replacement misuse and upstream error cases.
* Integration: route handlers with a mocked Supabase REST boundary; coordinator reads/writes, technician scope denial, pagination and no-write-on-validation-failure.
* E2E: extend the existing registry journey for API-mode list/create/reload plus empty, denied and error/retry states at the existing desktop/mobile projects when API mode is configured; mock mode remains covered by the existing spec.
* Skipped paths, with one-line reason: real Supabase integration is not run locally because no isolated credentials are present; the test boundary remains explicit and no mocked result is reported as DB evidence.

## Evidence (Passed/Failed/Not run/Blocked; never claim an unexecuted check)
Affected run, node scripts/harness.mjs test: PASSED (related Vitest; 5 registry service tests). Playwright was attempted and blocked before launch because Chromium is not installed in the environment.
Full run before review, node scripts/ci.mjs: PASSED 2026-12-10 (harness validation, lint, typecheck, 172 Vitest tests and production build). The CI script explicitly does not cover browser E2E or live database/RLS.
Manual checks (UI 375/768/1440, keyboard) and screenshot/log link: BLOCKED/not captured; browser executable is unavailable. Existing S1 registry screenshots and responsive coverage remain unchanged.

## Risk, security and UX review
Unknowns / mitigations / Impeccable critique if UI: API mode depends on the existing Supabase public URL/anon key and authenticated bearer cookie; mock mode remains the safe fallback when those are absent. Reuse the approved design blueprint and existing responsive registry sections. No images are added.

## Developer review guide (assistant updates after every run; see CLAUDE.md)
Review next (file:line and what to check):
* `src/lib/services/registry/service.ts:43-96` — bearer/cookie identity and server-derived profile role; confirm no client-supplied role or service key is trusted.
* `src/lib/services/registry/service.ts:149-224` — FK/serial/replacement validation, DTO mapping, and safe PostgREST error translation.
* `src/lib/services/registry/api-adapter.ts:1-42` — API-mode request/error behavior and cookie credentials.
* `src/features/registry/registry-screen.tsx:16-20,61-85` — API selection plus loading, empty, denied, error and retry states.
Developer to fill or decide: human reviewer Rand must review the security/contract boundary, run isolated Supabase integration evidence, perform 375/768/1440 manual checks, and replace any remaining `[FILL: ...]` markers in the PR description.

## Handoff
Status: Review-ready pending human review | Files changed: route handlers, registry service/API adapter, registry screen selection, focused service tests and this plan | Next step: push branch and open the PR with Rand as reviewer
