import { describe, expect, it, vi } from "vitest";
import { GET as listRoute } from "../../app/api/maintenance-plans/route";
import { createPlan, getPlan, listPlans, mapRestError, updatePlan } from "../../lib/services/plans/service";

const env = { NEXT_PUBLIC_SUPABASE_URL: "https://test-project.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key" };
const NOW = () => new Date("2026-12-11T10:00:00Z");
const COORD = "00000001-0000-4000-8000-000000000001";
const TECH = "00000001-0000-4000-8000-000000000002";
const PLAN = "00000005-0000-4000-8000-000000000001";
const SYSTEM = "00000003-0000-4000-8000-000000000001";

const token = (sub: string) => `h.${Buffer.from(JSON.stringify({ sub, exp: 4102444800 })).toString("base64url")}.s`;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const planRow = (overrides: Record<string, unknown> = {}) => ({
  id: PLAN,
  system_id: SYSTEM,
  interval_months: 6,
  anchor_date: "2026-06-15",
  timezone: "Asia/Beirut",
  status: "active",
  revision: 1,
  version: 3,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
  ...overrides,
});

type Handler = (url: URL, init?: RequestInit) => Response | undefined;
/** Fake PostgREST: answers the caller's profile by role, then delegates to the test handler. */
function supabase(role: "coordinator" | "technician" | "inactive", handler: Handler = () => undefined) {
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/profiles")) {
      return json([{ role: role === "inactive" ? "coordinator" : role, active: role !== "inactive" }]);
    }
    return handler(url, init) ?? json({ message: "unexpected" }, 500);
  });
}

const request = (path: string, init: RequestInit & { as?: string } = {}) =>
  new Request(`https://panelcare.test${path}`, {
    ...init,
    headers: { cookie: `sb-access-token=${token(init.as ?? COORD)}`, "content-type": "application/json", ...(init.headers as object) },
  });

describe("permissions", () => {
  it("refuses signed-out callers without touching the database", async () => {
    const fetchMock = supabase("coordinator");
    const result = await listPlans(new Request("https://panelcare.test/api/maintenance-plans"), { env, fetch: fetchMock });
    expect(result).toMatchObject({ status: 401, error: { code: "UNAUTHENTICATED" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses technicians and inactive accounts on every operation before reading plans", async () => {
    for (const role of ["technician", "inactive"] as const) {
      const fetchMock = supabase(role);
      const deps = { env, fetch: fetchMock };
      const results = [
        await listPlans(request("/api/maintenance-plans", { as: TECH }), deps),
        await getPlan(request(`/api/maintenance-plans/${PLAN}`, { as: TECH }), PLAN, deps),
        await createPlan(request("/api/maintenance-plans", { as: TECH, method: "POST", body: JSON.stringify({ systemId: SYSTEM, intervalMonths: 6, anchorDate: "2027-01-01", timezone: "Asia/Beirut" }) }), deps),
        await updatePlan(request(`/api/maintenance-plans/${PLAN}`, { as: TECH, method: "PATCH", body: JSON.stringify({ expectedVersion: 3, status: "paused" }) }), PLAN, deps),
      ];
      for (const result of results) expect(result).toMatchObject({ status: 403, error: { code: "FORBIDDEN" } });
      expect(fetchMock.mock.calls.every(([url]) => String(url).includes("/profiles"))).toBe(true);
    }
  });

  it("maps database refusals and errors without leaking their text", () => {
    expect(mapRestError({ status: 401 })).toMatchObject({ status: 401 });
    expect(mapRestError({ status: 403, code: "42501" })).toMatchObject({ status: 403 });
    expect(mapRestError({ status: 400, code: "PT409" })).toMatchObject({ status: 409 });
    expect(mapRestError({ status: 409, code: "23503" })).toMatchObject({ status: 400, error: { fieldErrors: { systemId: ["System not found."] } } });
    expect(mapRestError({ status: 400, code: "23514" })).toMatchObject({ status: 400 });
    expect(mapRestError({ status: 500, code: "XX000" })).toMatchObject({ status: 500, error: { message: "Maintenance plans are unavailable right now. Try again." } });
  });
});

describe("list and read", () => {
  it("lists plans with labels, server-side next occurrence, search and paging", async () => {
    const rows = [
      planRow({ solar_systems: { label: "Roof A", sites: { label: "Main house", customers: { display_name: "Nour Haddad" } } } }),
      planRow({ id: "00000005-0000-4000-8000-000000000002", status: "paused", solar_systems: { label: "Roof B", sites: { label: "Farm", customers: { display_name: "Adel Khoury" } } } }),
    ];
    const fetchMock = supabase("coordinator", (url) => (url.pathname.endsWith("/maintenance_plans") ? json(rows) : undefined));
    const all = await listPlans(request("/api/maintenance-plans"), { env, fetch: fetchMock, now: NOW });
    expect(all.ok && all.data.items.map((item) => [item.customerName, item.nextOccurrence])).toEqual([
      ["Adel Khoury", null],
      ["Nour Haddad", "2026-12-15"],
    ]);
    const searched = await listPlans(request("/api/maintenance-plans?q=farm&pageSize=1"), { env, fetch: fetchMock, now: NOW });
    expect(searched).toMatchObject({ ok: true, data: { total: 1, pageSize: 1, items: [{ siteLabel: "Farm" }] } });
  });

  it("passes filters to the database and validates the query", async () => {
    const fetchMock = supabase("coordinator", (url) => (url.pathname.endsWith("/maintenance_plans") ? json([]) : undefined));
    await listPlans(request(`/api/maintenance-plans?status=paused&systemId=${SYSTEM}`), { env, fetch: fetchMock, now: NOW });
    const planCall = String(fetchMock.mock.calls[1][0]);
    expect(planCall).toContain("status=eq.paused");
    expect(planCall).toContain(`system_id=eq.${SYSTEM}`);
    const invalid = await listPlans(request("/api/maintenance-plans?status=deleted"), { env, fetch: fetchMock });
    expect(invalid).toMatchObject({ status: 400, error: { code: "VALIDATION_FAILED" } });
  });

  it("reads one plan, and returns 404 for unknown or malformed ids", async () => {
    const fetchMock = supabase("coordinator", (url) => (url.searchParams.get("id") === `eq.${PLAN}` ? json([planRow()]) : json([])));
    expect(await getPlan(request("/x"), PLAN, { env, fetch: fetchMock })).toMatchObject({ ok: true, data: { id: PLAN, intervalMonths: 6, version: 3 } });
    expect(await getPlan(request("/x"), "00000005-0000-4000-8000-000000000099", { env, fetch: fetchMock })).toMatchObject({ status: 404 });
    expect(await getPlan(request("/x"), "not-a-uuid", { env, fetch: fetchMock })).toMatchObject({ status: 404 });
  });
});

describe("create", () => {
  const body = { systemId: SYSTEM, intervalMonths: 6, anchorDate: "2027-01-31", timezone: "Asia/Beirut" };

  it("creates a plan for an active system and returns 201", async () => {
    const fetchMock = supabase("coordinator", (url, init) => {
      if (url.pathname.endsWith("/solar_systems")) return json([{ id: SYSTEM, active: true }]);
      if (url.pathname.endsWith("/maintenance_plans") && init?.method === "POST") return json([planRow({ anchor_date: "2027-01-31", version: 1 })], 201);
      return undefined;
    });
    const result = await createPlan(request("/api/maintenance-plans", { method: "POST", body: JSON.stringify({ ...body, version: 99, revision: 99 }) }), { env, fetch: fetchMock });
    expect(result).toMatchObject({ ok: true, status: 201, data: { anchorDate: "2027-01-31", version: 1 } });
    const sent = JSON.parse(String(fetchMock.mock.calls[2][1]?.body));
    // Client-sent version/revision are ignored; only the four plan fields are written.
    expect(sent).toEqual({ system_id: SYSTEM, interval_months: 6, anchor_date: "2027-01-31", timezone: "Asia/Beirut" });
  });

  it("rejects invalid input and unknown or inactive systems, persisting nothing", async () => {
    for (const [input, systems] of [
      [{ ...body, intervalMonths: 0, anchorDate: "2027-02-30" }, []],
      [body, []],
      [body, [{ id: SYSTEM, active: false }]],
    ] as const) {
      const fetchMock = supabase("coordinator", (url) => (url.pathname.endsWith("/solar_systems") ? json(systems) : undefined));
      const result = await createPlan(request("/api/maintenance-plans", { method: "POST", body: JSON.stringify(input) }), { env, fetch: fetchMock });
      expect(result).toMatchObject({ status: 400, error: { code: "VALIDATION_FAILED" } });
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
    }
    const broken = await createPlan(request("/api/maintenance-plans", { method: "POST", body: "{" }), { env, fetch: supabase("coordinator") });
    expect(broken).toMatchObject({ status: 400 });
  });
});

describe("update, pause and resume", () => {
  it("updates in one statement guarded by the expected version", async () => {
    const fetchMock = supabase("coordinator", (url, init) =>
      init?.method === "PATCH" ? json([planRow({ status: "paused", version: 4 })]) : undefined,
    );
    const result = await updatePlan(request(`/api/maintenance-plans/${PLAN}`, { method: "PATCH", body: JSON.stringify({ expectedVersion: 3, status: "paused" }) }), PLAN, { env, fetch: fetchMock });
    expect(result).toMatchObject({ ok: true, data: { status: "paused", version: 4 } });
    const [url, init] = fetchMock.mock.calls[1];
    expect(String(url)).toContain(`id=eq.${PLAN}&version=eq.3`);
    expect(JSON.parse(String(init?.body))).toEqual({ status: "paused" });
  });

  it("returns 409 for a stale version and 404 for a missing plan", async () => {
    const stale = supabase("coordinator", (url, init) => (init?.method === "PATCH" ? json([]) : json([{ id: PLAN }])));
    expect(await updatePlan(request("/x", { method: "PATCH", body: JSON.stringify({ expectedVersion: 2, intervalMonths: 3 }) }), PLAN, { env, fetch: stale })).toMatchObject({
      status: 409,
      error: { code: "CONFLICT" },
    });
    const missing = supabase("coordinator", () => json([]));
    expect(await updatePlan(request("/x", { method: "PATCH", body: JSON.stringify({ expectedVersion: 2, status: "active" }) }), PLAN, { env, fetch: missing })).toMatchObject({ status: 404 });
  });

  it("rejects an empty change or bad values without writing", async () => {
    for (const input of [{ expectedVersion: 3 }, { status: "paused" }, { expectedVersion: 3, intervalMonths: 61 }, { expectedVersion: 3, anchorDate: "13/01/2027" }]) {
      const fetchMock = supabase("coordinator");
      const result = await updatePlan(request("/x", { method: "PATCH", body: JSON.stringify(input) }), PLAN, { env, fetch: fetchMock });
      expect(result).toMatchObject({ status: 400 });
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
    }
  });

  it("returns a safe 500 when the database is unreachable", async () => {
    const down = vi.fn<typeof fetch>(async (input) => {
      if (String(input).includes("/profiles")) return json([{ role: "coordinator", active: true }]);
      throw new TypeError("fetch failed");
    });
    expect(await getPlan(request("/x"), PLAN, { env, fetch: down })).toMatchObject({ status: 500, error: { code: "INTERNAL" } });
  });
});

describe("route", () => {
  it("answers 401 in the contract envelope with no-store", async () => {
    const response = await listRoute(new Request("https://panelcare.test/api/maintenance-plans"));
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ error: { code: "UNAUTHENTICATED" } });
  });
});
