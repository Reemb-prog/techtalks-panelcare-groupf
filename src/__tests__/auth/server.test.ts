import { describe, expect, it, vi } from "vitest";
import { POST as signInRoute } from "../../app/api/auth/sign-in/route";
import { createApiAuthAdapter } from "../../lib/auth/client";
import { authResponse, getProfile, getSession, serializeCookie, signIn, signOut } from "../../lib/auth/server";

const env = { NEXT_PUBLIC_SUPABASE_URL: "https://test-project.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key" };
const NOW = new Date("2026-12-11T10:00:00Z");
const nowSeconds = NOW.getTime() / 1000;
const USER = "00000001-0000-4000-8000-000000000001";

function jwt(sub: string, exp: number): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "HS256" })}.${part({ sub, exp, role: "authenticated" })}.signature`;
}

const profileRow = (overrides: Record<string, unknown> = {}) => ({
  id: USER,
  display_name: "Maya (demo coordinator)",
  email: "maya.coordinator@example.com",
  role: "coordinator",
  active: true,
  ...overrides,
});

const tokens = (access = jwt(USER, nowSeconds + 3600)) => ({ access_token: access, refresh_token: "refresh-1", expires_in: 3600, user: { id: USER } });

/** A fake Supabase: routes by URL, records calls. */
function supabase(handlers: { token?: (grant: string) => Response; profiles?: () => Response; logout?: () => Response }) {
  return vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    if (url.includes("/auth/v1/token")) return handlers.token?.(new URL(url).searchParams.get("grant_type") ?? "") ?? new Response("{}", { status: 500 });
    if (url.includes("/rest/v1/profiles")) return handlers.profiles?.() ?? new Response("[]", { status: 200 });
    if (url.includes("/auth/v1/logout")) return handlers.logout?.() ?? new Response(null, { status: 204 });
    return new Response("{}", { status: 404 });
  });
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const signInRequest = (body: unknown, contentType = "application/json") =>
  new Request("https://panelcare.test/api/auth/sign-in", { method: "POST", headers: { "content-type": contentType }, body: typeof body === "string" ? body : JSON.stringify(body) });
const withCookies = (cookie: string) => new Request("https://panelcare.test/api/auth/session", { headers: { cookie } });

describe("sign-in", () => {
  it("signs in, takes the role from the database and sets httpOnly cookies", async () => {
    const fetchMock = supabase({ token: () => json(tokens()), profiles: () => json([profileRow()]) });
    const outcome = await signIn(signInRequest({ email: " Maya.Coordinator@example.com ", password: "correct horse" }), { env, fetch: fetchMock, now: () => NOW });
    expect(outcome.result).toEqual({
      ok: true,
      status: 200,
      data: { userId: USER, displayName: "Maya (demo coordinator)", role: "coordinator", expiresAt: "2026-12-11T11:00:00.000Z" },
    });
    expect(outcome.cookies.map((cookie) => cookie.name)).toEqual(["sb-access-token", "sb-refresh-token"]);
    const tokenBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(tokenBody).toEqual({ email: "maya.coordinator@example.com", password: "correct horse" });
    // The profile is read with the user's own token, never a service key.
    expect(fetchMock.mock.calls[1][1]?.headers).toMatchObject({ apikey: "anon-key", Authorization: `Bearer ${tokens().access_token}` });
  });

  it("gives one generic message for a wrong password or unknown email", async () => {
    const outcome = await signIn(signInRequest({ email: "nobody@example.com", password: "x" }), {
      env,
      fetch: supabase({ token: () => json({ error: "invalid_grant", error_description: "Invalid login credentials" }, 400) }),
    });
    expect(outcome.result).toMatchObject({ status: 401, error: { code: "UNAUTHENTICATED", message: "Email or password is incorrect." } });
    expect(outcome.cookies).toEqual([]);
  });

  it("refuses an account with no profile or an inactive profile, and revokes its session", async () => {
    for (const rows of [[], [profileRow({ active: false })]]) {
      const fetchMock = supabase({ token: () => json(tokens()), profiles: () => json(rows) });
      const outcome = await signIn(signInRequest({ email: "rami.former@example.com", password: "pw" }), { env, fetch: fetchMock });
      expect(outcome.result).toMatchObject({ status: 403, error: { code: "FORBIDDEN" } });
      expect(outcome.cookies.every((cookie) => cookie.maxAge === 0)).toBe(true);
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/auth/v1/logout"))).toBe(true);
    }
  });

  it("validates input and accepts JSON only", async () => {
    const fetchMock = supabase({});
    const invalid = await signIn(signInRequest({ email: "not-an-email", password: "" }), { env, fetch: fetchMock });
    expect(invalid.result).toMatchObject({ status: 400, error: { code: "VALIDATION_FAILED" } });
    expect(Object.keys((invalid.result as { error: { fieldErrors: object } }).error.fieldErrors)).toEqual(["email", "password"]);
    const form = await signIn(signInRequest("email=a%40b.c&password=x", "application/x-www-form-urlencoded"), { env, fetch: fetchMock });
    expect(form.result).toMatchObject({ status: 400 });
    const broken = await signIn(signInRequest("{"), { env, fetch: fetchMock });
    expect(broken.result).toMatchObject({ status: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports rate limits and outages without details, and needs configuration", async () => {
    const limited = await signIn(signInRequest({ email: "a@b.co", password: "x" }), { env, fetch: supabase({ token: () => json({}, 429) }) });
    expect(limited.result).toMatchObject({ status: 401, error: { message: "Too many attempts. Wait a minute and try again." } });
    const down = await signIn(signInRequest({ email: "a@b.co", password: "x" }), { env, fetch: supabase({ token: () => json({ msg: "db exploded" }, 500) }) });
    expect(down.result).toMatchObject({ status: 500, error: { code: "INTERNAL" } });
    expect(JSON.stringify(down.result)).not.toContain("exploded");
    const unconfigured = await signIn(signInRequest({ email: "a@b.co", password: "x" }), { env: {}, fetch: supabase({}) });
    expect(unconfigured.result).toMatchObject({ status: 500 });
  });
});

describe("session", () => {
  it("returns null when signed out", async () => {
    const outcome = await getSession(withCookies(""), { env, fetch: supabase({}), now: () => NOW });
    expect(outcome.result).toEqual({ ok: true, status: 200, data: null });
  });

  it("returns the session for a valid access token", async () => {
    const access = jwt(USER, nowSeconds + 1800);
    const outcome = await getSession(withCookies(`sb-access-token=${access}`), { env, fetch: supabase({ profiles: () => json([profileRow()]) }), now: () => NOW });
    expect(outcome.result).toMatchObject({ ok: true, data: { userId: USER, role: "coordinator", expiresAt: "2026-12-11T10:30:00.000Z" } });
    expect(outcome.cookies).toEqual([]);
  });

  it("refreshes an expired access token and rotates both cookies", async () => {
    const expired = jwt(USER, nowSeconds - 10);
    const fetchMock = supabase({ token: (grant) => (grant === "refresh_token" ? json(tokens()) : json({}, 400)), profiles: () => json([profileRow()]) });
    const outcome = await getSession(withCookies(`sb-access-token=${expired}; sb-refresh-token=refresh-0`), { env, fetch: fetchMock, now: () => NOW });
    expect(outcome.result).toMatchObject({ ok: true, data: { role: "coordinator" } });
    expect(outcome.cookies.map((cookie) => [cookie.name, cookie.maxAge > 0])).toEqual([["sb-access-token", true], ["sb-refresh-token", true]]);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ refresh_token: "refresh-0" });
  });

  it("signs out a session whose refresh fails, whose token is forged, or whose profile was deactivated", async () => {
    const failedRefresh = await getSession(withCookies(`sb-refresh-token=stale`), { env, fetch: supabase({ token: () => json({}, 400) }), now: () => NOW });
    expect(failedRefresh.result).toMatchObject({ ok: true, data: null });
    expect(failedRefresh.cookies.every((cookie) => cookie.maxAge === 0)).toBe(true);

    const forged = await getSession(withCookies(`sb-access-token=${jwt(USER, nowSeconds + 3600)}`), { env, fetch: supabase({ profiles: () => json({ message: "JWSError" }, 401) }), now: () => NOW });
    expect(forged.result).toMatchObject({ ok: true, data: null });

    const inactive = await getSession(withCookies(`sb-access-token=${jwt(USER, nowSeconds + 3600)}`), { env, fetch: supabase({ profiles: () => json([profileRow({ active: false })]) }), now: () => NOW });
    expect(inactive.result).toMatchObject({ ok: true, data: null });
    expect(inactive.cookies.every((cookie) => cookie.maxAge === 0)).toBe(true);
  });

  it("does not sign the user out when Supabase is briefly unreachable", async () => {
    const outcome = await getSession(withCookies(`sb-access-token=${jwt(USER, nowSeconds + 3600)}`), { env, fetch: supabase({ profiles: () => json({}, 503) }), now: () => NOW });
    expect(outcome.result).toMatchObject({ ok: false, status: 500 });
    expect(outcome.cookies).toEqual([]);
  });

  it("profile requires a session", async () => {
    expect((await getProfile(withCookies(""), { env, fetch: supabase({}) })).result).toMatchObject({ status: 401, error: { code: "UNAUTHENTICATED" } });
  });
});

describe("sign-out and cookies", () => {
  it("revokes the Supabase session and clears both cookies", async () => {
    const fetchMock = supabase({});
    const outcome = await signOut(withCookies(`sb-access-token=${jwt(USER, nowSeconds + 3600)}`), { env, fetch: fetchMock });
    expect(outcome.result).toEqual({ ok: true, status: 200, data: null });
    expect(outcome.cookies.every((cookie) => cookie.maxAge === 0)).toBe(true);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/auth/v1/logout");
  });

  it("serializes cookies as httpOnly, SameSite=Lax, Secure on https only", () => {
    expect(serializeCookie({ name: "sb-access-token", value: "a.b.c", maxAge: 60 }, true)).toBe("sb-access-token=a.b.c; Path=/; HttpOnly; SameSite=Lax; Max-Age=60; Secure");
    expect(serializeCookie({ name: "sb-access-token", value: "", maxAge: 0 }, false)).toBe("sb-access-token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
    const response = authResponse(new Request("https://panelcare.test/x"), { result: { ok: true, status: 200, data: null }, cookies: [{ name: "a", value: "1", maxAge: 5 }, { name: "b", value: "2", maxAge: 5 }] });
    expect(response.headers.getSetCookie()).toHaveLength(2);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("route answers in the contract envelope and never echoes the password", async () => {
    const response = await signInRoute(signInRequest({ email: "bad", password: "hunter2" }));
    const text = await response.text();
    expect(response.status).toBe(400);
    expect(JSON.parse(text)).toMatchObject({ error: { code: "VALIDATION_FAILED" } });
    expect(text).not.toContain("hunter2");
  });
});

describe("browser auth adapter", () => {
  it("calls the PanelCare routes and passes errors through", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => json({ error: { code: "UNAUTHENTICATED", message: "Email or password is incorrect." } }, 401));
    const adapter = createApiAuthAdapter(fetchMock);
    const result = await adapter.signIn({ email: "a@b.co", password: "x" });
    expect(adapter.source).toBe("api");
    expect(result).toEqual({ ok: false, status: 401, error: { code: "UNAUTHENTICATED", message: "Email or password is incorrect." } });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/auth/sign-in");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ email: "a@b.co", password: "x" });
  });

  it("reports being offline instead of throwing", async () => {
    const adapter = createApiAuthAdapter(vi.fn<typeof fetch>(async () => {
      throw new TypeError("Failed to fetch");
    }));
    expect(await adapter.getSession()).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
  });
});
