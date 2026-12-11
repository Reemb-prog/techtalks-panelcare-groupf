# feat(PC-S2-02): real Supabase sign-in with server-checked httpOnly session

Local task ID: PC-S2-02
Actual Jira issue key and URL: KAN-23, https://techtalks-panelcare.atlassian.net/browse/KAN-23
Sprint / member / reviewer: S2 / Reem W. Basho (owner; code written by the assistant in Rand Al Yaman's clone at Rand's request) / **[FILL: non-author reviewer, Mahdi or Tarek, since Rand drove this work]**
Target main | Review-ready day: December 11, 2026 (planned D6)

## User outcome and boundary

The demo role buttons are replaced by a real sign-in when Supabase is configured.

- **Sign-in:** `POST /api/auth/sign-in` with JSON `{ email, password }`. Supabase Auth checks the password; the role is read from `public.profiles` with the user's own token. One generic message for every wrong-credential case; inactive or profile-less accounts get 403 and their Supabase session is revoked.
- **Session:** tokens live only in `HttpOnly; SameSite=Lax` cookies (`Secure` on https). `GET /api/auth/session` returns the session or `null`, refreshing an expiring access token and rotating both cookies. A rejected token, failed refresh or deactivated profile clears the cookies; a Supabase outage returns 500 and keeps them.
- **Profile and sign-out:** `GET /api/auth/profile` (401 when signed out); `POST /api/auth/sign-out` revokes and clears.
- **Login page:** email and password form in live mode; the S1 demo role page appears only when the public Supabase settings are missing (local demo, tests).
- **Provider:** "live" mode uses the real auth adapter, rechecks the session when the tab regains focus, and blocks demo `signInAs`. Screens their owners have not switched yet still use mock data, signed in to the same role, and the banner says so.

Not in this PR:
- Switching registry, plans, dispatch and technician screens to real data (PC-S2-03/04/06/07).
- Playwright against staging (needs a staging URL and test password).

## Approved plan and dependencies

- Plan: `worklogs/PC-S2-02/plan.md`. Decision-level (auth/role model). Approval as reported by Rand on December 11 that Reem approved the assistant completing the remaining S2 work; not independently verified in Jira.
- Contract: `AuthAdapter`, `Session`, `Profile` in `src/types`, unchanged.
- Merged dependency: PC-S2-01 (#26).
- Change requests: none. No schema change and no new npm dependency.

## Test evidence (do not claim unexecuted checks)

Tests added (docs/TESTING.md), per layer and paths covered (happy / misuse / error):

* Unit and integration with a mocked Supabase boundary: `src/__tests__/auth/server.test.ts`, 16 tests.
  * Sign-in: role from the database and the user's own token, cookies set; generic wrong-password message; no or inactive profile → 403 and revoke; validation, JSON-only, broken JSON; rate limit; outage without leaking text; unconfigured server.
  * Session: signed out, valid, refresh and rotate, failed refresh, forged token, deactivated profile, outage keeps cookies; profile needs a session.
  * Sign-out revokes and clears; cookie attributes; the route never echoes the password; browser adapter error passthrough and offline.
* E2E: none (see "Not in this PR").

Commands, environment and exact result:
`node scripts/ci.mjs` on Windows 11, December 11: PASS for lint, typecheck, Vitest (17 files, 183 tests) and the production build. `node scripts/harness.mjs check` (with `CI=1`, because this clone is set to member `rand`): branch, sprint and owner OK; all changed paths allowed.

Manual desktop/mobile or Impeccable critique output and screenshots for UI:
**[FILL: screenshots of /login at 375, 768 and 1440, and confirmation that the coordinator and technician each sign in and land on their home]**

Real API/DB/RLS/storage/scheduler tests for backend:
Against the isolated test project `hbolsyvtgvhknyfilcmb` through `next dev` on localhost: `/login` shows the password form and no demo buttons; wrong password → 401 generic message; form-encoded POST → 400; no cookie → session `null`; forged token → `null` and both cookies cleared; profile without cookie → 401. A successful sign-in was not run by the assistant, because the seed's test password is supplied at seed time and is not in the repository.

Security/privacy review and image manifest entries:
- Only the public anon key is used; no service key is read anywhere in this change.
- Tokens are never exposed to browser JavaScript. Sign-in accepts JSON only, so a cross-site form cannot post to it.
- Supabase leaked-password protection is off on the project; Reem should enable it.
- No images added.

## Edge cases and rollback

- Covered: wrong password, unknown email (same message), inactive account, missing profile, expired access token, revoked/forged token, failed refresh, Supabase down, offline browser, double submit (button disabled while pending), already signed in (redirect to role home).
- Rollback: unset the two `NEXT_PUBLIC_SUPABASE_*` variables to return to the demo sign-in, or revert the PR. No data or schema changes.

## Where to look first

- `src/lib/auth/server.ts:183`: refresh and expiry, and when cookies are cleared versus kept.
- `src/lib/auth/server.ts:258`: inactive and profile-less accounts are refused and revoked.
- `src/lib/auth/server.ts:289`: cookie attributes.
- `src/components/layout/adapters-provider.tsx:56`: live mode mirrors the real role into screens still on mock data.
- `src/app/(auth)/login/live-sign-in.tsx`: error, field-error and pending states.

## Human reviewer

Reviewer name (must not be author): **[FILL: Mahdi or Tarek]**; owner and security approval: Reem W. Basho
Result and follow-up: **[FILL: review result and any requested changes]**

Checklist:

* [x] Plan written before code (human-approved if decision-level, per D11)
* [x] Work within allowed paths and acceptance tests
* [x] Tests added for every behavior change (happy/misuse/error where relevant), without duplicate or snapshot-heavy tests
* [x] Actual checks passed or explicitly marked Blocked
* [x] No secrets/PII/unlicensed imagery
* [ ] Jira linked, reviewer requested, evidence captured
* [ ] Rebase/retest after main changed

🤖 Generated with [Claude Code](https://claude.com/claude-code)
