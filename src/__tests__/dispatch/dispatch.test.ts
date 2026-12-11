import { describe, expect, it, vi } from "vitest";
import { GET as jobsRoute } from "../../app/api/jobs/route";
import { createApiDispatchAdapter, toSearch } from "../../lib/services/dispatch/client";
import { getJob, listJobs, listTechnicians, mapDispatchError, updateJob } from "../../lib/services/dispatch/service";

const env = { NEXT_PUBLIC_SUPABASE_URL: "https://test-project.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key" };
const NOW = () => new Date("2026-12-11T10:00:00Z");
const COORD = "00000001-0000-4000-8000-000000000001";
const TECH = "00000001-0000-4000-8000-000000000002";
const OTHER = "00000001-0000-4000-8000-000000000003";
const JOB = "00000007-0000-4000-8000-000000000002";

const token = (sub: string) => `h.${Buffer.from(JSON.stringify({ sub, exp: 4102444800 })).toString("base64url")}.s`;
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

const jobRow = (overrides: Record<string, unknown> = {}) => ({
  id: JOB, plan_id: "p1", system_id: "s1", scheduled_date: "2026-12-20", technician_id: TECH, status: "assigned", version: 4,
  last_change_reason: null, completed_at: null, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
  solar_systems: { label: "Roof A", sites: { label: "Main house", city: "Beirut", customers: { display_name: "Nour Haddad" } } },
  profiles: { display_name: "Omar Saleh" }, service_reports: null,
  ...overrides,
});

type Handler = (url: URL, init?: RequestInit) => Response | undefined;
function supabase(role: "coordinator" | "technician", handler: Handler = () => undefined) {
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/profiles") && url.searchParams.get("select") === "role,active") return json([{ role, active: true }]);
    return handler(url, init) ?? json({ message: "unexpected" }, 500);
  });
}
const req = (path: string, init: { as?: string; body?: unknown } = {}) =>
  new Request(`https://panelcare.test${path}`, {
    method: init.body === undefined ? "GET" : "PATCH",
    headers: { cookie: `sb-access-token=${token(init.as ?? COORD)}`, "content-type": "application/json" },
    body: init.body === undefined ? undefined : typeof init.body === "string" ? init.body : JSON.stringify(init.body),
  });
const jobCalls = (fetchMock: ReturnType<typeof supabase>) => fetchMock.mock.calls.map(([url, init]) => [String(url), init] as const).filter(([url]) => url.includes("/maintenance_jobs"));

describe("list and read", () => {
  it("lists with labels, filters in the database and exact paging", async () => {
    const fetchMock = supabase("coordinator", (url) => (url.pathname.endsWith("/maintenance_jobs") ? json([jobRow({ service_reports: { id: "r1" } })], 200, { "Content-Range": "0-0/37" }) : undefined));
    const result = await listJobs(req(`/api/jobs?status=assigned&status=in_progress&from=2026-12-01&to=2026-12-31&technicianId=unassigned&page=2&pageSize=10`), { env, fetch: fetchMock });
    expect(result).toMatchObject({ ok: true, data: { total: 37, page: 2, pageSize: 10, items: [{ customerName: "Nour Haddad", city: "Beirut", technicianName: "Omar Saleh", reportId: "r1" }] } });
    const [url, init] = jobCalls(fetchMock)[0];
    expect(url).toContain("status=in.(assigned,in_progress)");
    expect(url).toContain("scheduled_date=gte.2026-12-01");
    expect(url).toContain("scheduled_date=lte.2026-12-31");
    expect(url).toContain("technician_id=is.null");
    expect(url).toContain("offset=10&limit=10");
    expect(init?.headers).toMatchObject({ Prefer: "count=exact" });
  });

  it("always limits technicians to their own jobs, whatever filter they send", async () => {
    const fetchMock = supabase("technician", (url) => (url.pathname.endsWith("/maintenance_jobs") ? json([], 200, { "Content-Range": "*/0" }) : undefined));
    await listJobs(req(`/api/jobs?technicianId=${OTHER}`, { as: TECH }), { env, fetch: fetchMock });
    const [url] = jobCalls(fetchMock)[0];
    expect(url).toContain(`technician_id=eq.${TECH}`);
    expect(url).not.toContain(OTHER);
  });

  it("searches labels after the read and rejects bad queries", async () => {
    const rows = [jobRow(), jobRow({ id: "j2", solar_systems: { label: "Barn", sites: { label: "Farm", city: "Zahle", customers: { display_name: "Adel" } } } })];
    const fetchMock = supabase("coordinator", (url) => (url.pathname.endsWith("/maintenance_jobs") ? json(rows) : undefined));
    expect(await listJobs(req("/api/jobs?q=zahle"), { env, fetch: fetchMock })).toMatchObject({ ok: true, data: { total: 1, items: [{ city: "Zahle" }] } });
    expect(await listJobs(req("/api/jobs?status=lost"), { env, fetch: fetchMock })).toMatchObject({ status: 400 });
    expect(await listJobs(req("/api/jobs?from=2026-12-31&to=2026-12-01"), { env, fetch: fetchMock })).toMatchObject({ status: 400 });
  });

  it("hides jobs the caller cannot see as 404", async () => {
    const hidden = supabase("technician", (url) => (url.pathname.endsWith("/maintenance_jobs") ? json([]) : undefined));
    expect(await getJob(req(`/api/jobs/${JOB}`, { as: OTHER }), JOB, { env, fetch: hidden })).toMatchObject({ status: 404 });
    const leaked = supabase("technician", (url) => (url.pathname.endsWith("/maintenance_jobs") ? json([jobRow({ technician_id: OTHER })]) : undefined));
    expect(await getJob(req(`/api/jobs/${JOB}`, { as: TECH }), JOB, { env, fetch: leaked })).toMatchObject({ status: 404 });
    expect(await getJob(req("/api/jobs/x"), "not-a-uuid", { env, fetch: hidden })).toMatchObject({ status: 404 });
  });

  it("route returns 401 without a session", async () => {
    const response = await jobsRoute(new Request("https://panelcare.test/api/jobs"));
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});

describe("actions", () => {
  function jobStore(role: "coordinator" | "technician", row: Record<string, unknown>, patchResponse?: Response) {
    return supabase(role, (url, init) => {
      if (!url.pathname.endsWith("/maintenance_jobs")) return undefined;
      if (init?.method === "PATCH") return patchResponse ?? json([{ id: JOB }]);
      return json([row]);
    });
  }
  const patch = (fetchMock: ReturnType<typeof supabase>) => {
    const call = jobCalls(fetchMock).find(([, init]) => init?.method === "PATCH");
    return call ? { url: call[0], body: JSON.parse(String(call[1]?.body)) } : null;
  };

  it("coordinator assigns, unassigns, reschedules, cancels and reactivates with version-guarded writes", async () => {
    const cases: [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>][] = [
      [jobRow({ status: "scheduled", technician_id: null }), { action: "assign", expectedVersion: 4, technicianId: OTHER }, { status: "assigned", technician_id: OTHER }],
      [jobRow(), { action: "unassign", expectedVersion: 4 }, { status: "scheduled", technician_id: null }],
      [jobRow(), { action: "reschedule", expectedVersion: 4, scheduledDate: "2026-12-24", reason: "Customer away" }, { status: "assigned", scheduled_date: "2026-12-24", last_change_reason: "Customer away" }],
      [jobRow(), { action: "cancel", expectedVersion: 4, reason: "Site closed" }, { status: "cancelled", technician_id: null, last_change_reason: "Site closed" }],
      [jobRow({ status: "cancelled", technician_id: null }), { action: "reactivate", expectedVersion: 4, reason: "Open again" }, { status: "scheduled", last_change_reason: "Open again" }],
    ];
    for (const [row, body, expected] of cases) {
      const fetchMock = jobStore("coordinator", row);
      const result = await updateJob(req(`/api/jobs/${JOB}`, { body }), JOB, { env, fetch: fetchMock, now: NOW });
      expect(result.ok, JSON.stringify(body)).toBe(true);
      const sent = patch(fetchMock)!;
      expect(sent.url).toContain(`id=eq.${JOB}&version=eq.4`);
      expect(sent.body).toEqual(expected);
    }
  });

  it("technician starts only their own assigned job; cannot assign or touch others' jobs", async () => {
    const start = jobStore("technician", jobRow());
    expect((await updateJob(req("/x", { as: TECH, body: { action: "start", expectedVersion: 4 } }), JOB, { env, fetch: start })).ok).toBe(true);
    expect(patch(start)!.body).toEqual({ status: "in_progress" });

    const selfAssign = jobStore("technician", jobRow({ status: "scheduled", technician_id: null }));
    expect(await updateJob(req("/x", { as: TECH, body: { action: "assign", expectedVersion: 4, technicianId: TECH } }), JOB, { env, fetch: selfAssign })).toMatchObject({ status: 404 });
    const notMine = jobStore("technician", jobRow({ technician_id: OTHER }));
    expect(await updateJob(req("/x", { as: TECH, body: { action: "start", expectedVersion: 4 } }), JOB, { env, fetch: notMine })).toMatchObject({ status: 404 });
    const cancel = jobStore("technician", jobRow());
    expect(await updateJob(req("/x", { as: TECH, body: { action: "cancel", expectedVersion: 4, reason: "Not needed" } }), JOB, { env, fetch: cancel })).toMatchObject({ status: 403 });
    for (const fetchMock of [selfAssign, notMine, cancel]) expect(patch(fetchMock)).toBeNull();
  });

  it("returns 409 for illegal transitions and stale versions, before or at the write", async () => {
    const illegal = jobStore("coordinator", jobRow({ status: "completed" }));
    expect(await updateJob(req("/x", { body: { action: "cancel", expectedVersion: 4, reason: "Late" } }), JOB, { env, fetch: illegal })).toMatchObject({ status: 409 });
    const stale = jobStore("coordinator", jobRow());
    expect(await updateJob(req("/x", { body: { action: "unassign", expectedVersion: 3 } }), JOB, { env, fetch: stale })).toMatchObject({ status: 409 });
    expect(patch(illegal)).toBeNull();
    expect(patch(stale)).toBeNull();
    const raced = jobStore("coordinator", jobRow(), json([]));
    expect(await updateJob(req("/x", { body: { action: "unassign", expectedVersion: 4 } }), JOB, { env, fetch: raced })).toMatchObject({ status: 409, error: { code: "CONFLICT" } });
  });

  it("validates input: past dates, missing reasons, unknown actions, inactive technicians, taken dates", async () => {
    const fetchMock = jobStore("coordinator", jobRow());
    for (const body of [
      { action: "reschedule", expectedVersion: 4, scheduledDate: "2026-12-10", reason: "Earlier" },
      { action: "cancel", expectedVersion: 4, reason: " " },
      { action: "complete", expectedVersion: 4 },
      { action: "assign", expectedVersion: 4 },
    ]) {
      expect(await updateJob(req("/x", { body }), JOB, { env, fetch: fetchMock, now: NOW }), JSON.stringify(body)).toMatchObject({ status: 400 });
    }
    expect(patch(fetchMock)).toBeNull();
    const inactive = jobStore("coordinator", jobRow({ status: "scheduled", technician_id: null }), json({ code: "PT400", message: "Choose an active technician." }, 400));
    expect(await updateJob(req("/x", { body: { action: "assign", expectedVersion: 4, technicianId: OTHER } }), JOB, { env, fetch: inactive })).toMatchObject({ status: 400, error: { fieldErrors: { technicianId: ["Choose an active technician."] } } });
    const taken = jobStore("coordinator", jobRow(), json({ code: "23505", message: "duplicate key" }, 409));
    expect(await updateJob(req("/x", { body: { action: "reschedule", expectedVersion: 4, scheduledDate: "2026-12-24", reason: "Move" } }), JOB, { env, fetch: taken, now: NOW })).toMatchObject({ status: 409, error: { fieldErrors: { scheduledDate: ["Date already used by this plan."] } } });
  });

  it("maps database refusals without leaking text", () => {
    expect(mapDispatchError({ status: 403, code: "PT403", message: "internal detail" })).toMatchObject({ status: 403 });
    expect(mapDispatchError({ status: 400, code: "PT409" })).toMatchObject({ status: 409 });
    expect(JSON.stringify(mapDispatchError({ status: 500, code: "XX000", message: "secret" }))).not.toContain("secret");
  });
});

describe("technicians", () => {
  it("lists technicians for coordinators only", async () => {
    const fetchMock = supabase("coordinator", (url) => (url.searchParams.get("role") === "eq.technician" ? json([{ id: TECH, display_name: "Omar Saleh", active: true }]) : undefined));
    expect(await listTechnicians(req("/api/technicians"), { env, fetch: fetchMock })).toEqual({ ok: true, status: 200, data: [{ id: TECH, displayName: "Omar Saleh", active: true }] });
    expect(await listTechnicians(req("/api/technicians", { as: TECH }), { env, fetch: supabase("technician") })).toMatchObject({ status: 403 });
  });
});

describe("browser adapter", () => {
  it("encodes status arrays and passes errors through", async () => {
    expect(toSearch({ status: ["assigned", "in_progress"], q: "", page: 2, technicianId: undefined })).toBe("?status=assigned&status=in_progress&page=2");
    const fetchMock = vi.fn<typeof fetch>(async () => json({ error: { code: "CONFLICT", message: "Stale" } }, 409));
    const result = await createApiDispatchAdapter(fetchMock).updateJob(JOB, { action: "unassign", expectedVersion: 1 });
    expect(result).toEqual({ ok: false, status: 409, error: { code: "CONFLICT", message: "Stale" } });
    expect(fetchMock.mock.calls[0][1]?.method).toBe("PATCH");
  });
});

describe("completion route", () => {
  it("is wired to the completion service: 401 without a session, contract envelope, no-store", async () => {
    const { POST } = await import("../../app/api/jobs/[id]/complete/route");
    const response = await POST(new Request(`https://panelcare.test/api/jobs/${JOB}/complete`, { method: "POST", body: "{}" }), { params: Promise.resolve({ id: JOB }) });
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ error: { code: "UNAUTHENTICATED" } });
  });
});
