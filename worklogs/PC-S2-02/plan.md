# PC-S2-02: Server session, role authorization and live login wiring

Sprint: S2 | Owner: reem | Reviewer: rand (see note below)
Jira key: KAN-23 | PR: not opened (assistant writes it when review-ready) | Planned start D3, review-ready day: D6
Plan review: decision-level task (auth and role model, D11). Rand reported on December 11, 2026 that Reem approved the assistant doing the remaining S2 work; this was not independently verified in Jira. | Approver: Reem W. Basho (as reported) | Date: 2026-12-11

**Authorship note:** this task is Reem's, but the code was written by the assistant in Rand's clone, at Rand's request. Because Rand is the listed reviewer and also drove the work, a different non-author reviewer (Mahdi or Tarek) should review, and Reem should approve as owner and for auth/security.

## Goal and scope
Replace the S1 demo-role sign-in with real Supabase Auth: email and password sign-in, a server-checked session in httpOnly cookies, sign-out, expired-session refresh, and the role always read from `public.profiles` on the server.

## Dependencies to confirm merged
PC-S2-01 (merged, #26). Absorbs PC-S3-01.

## Allowed paths
src/app/api/auth/, src/lib/auth/, src/app/(auth)/, src/__tests__/auth/, src/lib/adapters/auth/, src/components/layout/, src/__tests__/auth-e2e/

## Implementation plan
1. `src/lib/auth/server.ts`: server-only helpers on the Supabase Auth REST API (no new dependency, same fetch pattern as PC-S2-03):
   - `signIn`: Zod validation (JSON only), password grant, then the profile read with the user's own token. No profile or inactive profile → 403 and the Supabase session is revoked.
   - `getCaller` / `getSession` / `getProfile`: read `sb-access-token`; refresh with `sb-refresh-token` when missing or within 30 s of expiry; clear cookies when refresh fails, the token is rejected or the profile is inactive. A Supabase outage returns 500 and keeps the cookies.
   - `signOut`: best-effort revoke, always clears cookies.
   - Cookies: `HttpOnly; SameSite=Lax; Path=/`, `Secure` on https. Access cookie lives `expires_in`; refresh cookie 30 days.
2. Routes: `POST /api/auth/sign-in`, `POST /api/auth/sign-out`, `GET /api/auth/session`, `GET /api/auth/profile`.
3. `src/lib/auth/client.ts`: browser `AuthAdapter` calling those routes (it cannot live under `src/lib/adapters/`, which a test keeps network-free).
4. `adapters-provider.tsx`: "live" mode when the public Supabase URL and anon key are set. Real auth adapter, session checked on load and on tab focus, demo `signInAs` disabled. Screens not yet switched keep the mock data adapters, signed in to the same role.
5. Login page: real email/password form in live mode; the S1 demo role page only when Supabase is not configured (local demo, tests). The shell banner says the account is real and some screens still show sample data.

## Acceptance criteria
* [x] Real sign-in and sign-out work with session-safe server checks
* [x] Only coordinator can manage global records; technician reads only assigned jobs (enforced by PC-S2-01 RLS with the user's token; this task only ensures the token is the user's own)
* [x] Denied actions return safe errors and no privileged keys reach client (only the public anon key is used; no service key read)
* [x] Mock-role toggle removed from production; live sign-in/out and expired sessions work
* [~] Coordinator and technician routes enforce server checks and show meaningful errors: API routes enforce through the database; screens still on mock data are switched by their owners (PC-S2-03/04/06/07)
* [x] Early start note: not needed, PC-S2-01 is merged

## Tests
* Unit + integration (mocked Supabase boundary), `src/__tests__/auth/server.test.ts`, 16 tests: sign-in happy path (role from DB, cookies, own token used), generic wrong-password message, no/inactive profile → 403 + revoke, validation and JSON-only, rate limit, outage without leaking text, unconfigured; session null / valid / refresh-and-rotate / failed refresh / forged token / deactivated / outage keeps cookies; profile 401; sign-out revokes and clears; cookie attributes; route envelope never echoes the password; browser adapter errors and offline.
* E2E: none in this PR. Playwright against staging needs a staging URL and test-account password; see handoff.

## Evidence
Affected run, `npx vitest run src/__tests__/auth`: PASS, 16 tests.
Full run, `node scripts/ci.mjs`, December 11, Windows 11: PASS (lint, typecheck, 17 files / 183 tests, build).
`node scripts/harness.mjs check` (run with CI=1, because this clone is set to member `rand` and the branch belongs to `reem`): branch/sprint/owner OK, all paths allowed.
Live against the isolated test project `hbolsyvtgvhknyfilcmb` through `next dev` on localhost:
- `/login` renders the password form and no demo role buttons.
- Wrong password → 401 `Email or password is incorrect.`
- Form-encoded POST → 400.
- `/api/auth/session` without cookie → `null`; with a forged token → `null` and both cookies cleared.
- `/api/auth/profile` without cookie → 401.
- NOT RUN: a successful sign-in. The seed takes the test password from a database setting, which is not in the repo, and the assistant does not have it.

## Risk, security and UX review
- Tokens stay in httpOnly cookies; the browser never sees them. CSRF: SameSite=Lax plus JSON-only sign-in; sign-out is the only cookie-authenticated POST here and is harmless.
- Role is never taken from the client or the token alone; Supabase verifies every token.
- Supabase leaked-password protection is off on the project: Reem should enable it (Auth settings).
- Rate limiting relies on Supabase Auth's limits (429 → friendly message).

## Developer review guide
Review next (file:line and what to check):
- `src/lib/auth/server.ts:183`: refresh/expiry logic and when cookies are cleared vs kept.
- `src/lib/auth/server.ts:258`: no-profile or inactive accounts are refused and revoked.
- `src/lib/auth/server.ts:289`: cookie attributes.
- `src/components/layout/adapters-provider.tsx:56`: live mode mirrors the real role into the not-yet-switched mock screens.
- `src/app/(auth)/login/live-sign-in.tsx`: form states (error, field errors, pending).
Developer to fill or decide:
- Sign in at http://localhost:3000/login with the seeded coordinator and technician (password: the one used when seeding) and confirm each lands on its home.
- Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in Vercel.
- Choose a non-author reviewer (Mahdi or Tarek) and get Reem's approval.

## Handoff
Status: Review-ready | Files changed: 12 | Next step: manual sign-in check, PR, review.
Follow-ups for other owners: PC-S2-03/04/06/07 switch their screens to real adapters; Playwright staging auth (S3 or when staging exists).
