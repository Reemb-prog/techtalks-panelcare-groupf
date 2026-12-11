import { describe, expect, it, vi } from "vitest";
import { POST as generateRoute } from "../../app/api/maintenance/generate/route";
import { occurrencesInWindow } from "../../lib/adapters/maintenance/recurrence";
import { bearerToken, isCronAuthorized, mapDatabaseError, runCronGeneration, runManualGeneration } from "../../lib/scheduler/service";
import type { GenerationRunResult } from "../../types";

const env = {
  NEXT_PUBLIC_SUPABASE_URL: "https://test-project.supabase.co/",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "service-key",
  CRON_SECRET: "cron-secret-value",
};

const runResult: GenerationRunResult = {
  runId: "0000aaaa-0000-4000-8000-000000000001",
  businessDate: "2026-12-11",
  windowEnd: "2027-03-11",
  inserted: 4,
  skipped: 3,
  cancelled: 0,
  conflicts: [],
  failed: 0,
  ranAt: "2026-12-11T08:00:00.000Z",
};

function databaseReturning(status: number, body: unknown) {
  return vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
}

const manual = (init: RequestInit = {}) => new Request("http://localhost/api/maintenance/generate", { method: "POST", ...init });
const cron = (authorization?: string) =>
  new Request("http://localhost/api/cron/maintenance", { headers: authorization ? { authorization } : {} });

describe("recurrence parity with the database scheduler (seed plans on 2026-12-11)", () => {
  // Same expectations as step B of supabase/tests/scheduler.sql.
  it.each([
    ["monthly from Jan 31", { anchorDate: "2026-01-31", intervalMonths: 1 }, ["2026-12-31", "2027-01-31", "2027-02-28"]],
    ["quarterly from Mar 15 (window end excluded)", { anchorDate: "2026-03-15", intervalMonths: 3 }, ["2026-12-15"]],
    ["yearly from Nov 25", { anchorDate: "2025-11-25", intervalMonths: 12 }, []],
    ["monthly from Feb 20", { anchorDate: "2026-02-20", intervalMonths: 1 }, ["2026-12-20", "2027-01-20", "2027-02-20"]],
  ])("%s", (_, plan, expected) => {
    expect(occurrencesInWindow({ ...plan, status: "active" }, "2026-12-11")).toEqual(expected);
  });
});

describe("request credentials", () => {
  it("reads the caller's token from the Authorization header or the Supabase cookie", () => {
    expect(bearerToken(manual({ headers: { authorization: "Bearer user-jwt" } }))).toBe("user-jwt");
    expect(bearerToken(manual({ headers: { cookie: "theme=dark; sb-access-token=cookie-jwt" } }))).toBe("cookie-jwt");
    expect(bearerToken(manual())).toBeNull();
  });

  it("accepts the cron secret only when it matches exactly", () => {
    expect(isCronAuthorized(cron("Bearer cron-secret-value"), env.CRON_SECRET)).toBe(true);
    expect(isCronAuthorized(cron("Bearer cron-secret-valuX"), env.CRON_SECRET)).toBe(false);
    expect(isCronAuthorized(cron("Bearer short"), env.CRON_SECRET)).toBe(false);
    expect(isCronAuthorized(cron("cron-secret-value"), env.CRON_SECRET)).toBe(false);
    expect(isCronAuthorized(cron(), env.CRON_SECRET)).toBe(false);
    expect(isCronAuthorized(cron("Bearer "), undefined)).toBe(false);
  });

  it("maps database errors to the contract without leaking raw details", () => {
    expect(mapDatabaseError(403, { code: "PT403", message: "Only coordinators can generate visits." })).toMatchObject({
      status: 403,
      error: { code: "FORBIDDEN", message: "Only coordinators can generate visits." },
    });
    expect(mapDatabaseError(404, { code: "PT404", message: "Maintenance plan not found." })).toMatchObject({ status: 404 });
    expect(mapDatabaseError(401, { code: "PGRST301", message: "JWT expired" })).toMatchObject({ status: 401, error: { code: "UNAUTHENTICATED" } });
    const internal = mapDatabaseError(500, { code: "XX000", message: "relation secret_table does not exist" });
    expect(internal).toMatchObject({ status: 500, error: { code: "INTERNAL" } });
    expect(JSON.stringify(internal)).not.toContain("secret_table");
  });
});

describe("POST /api/maintenance/generate", () => {
  it("runs as the signed-in caller and returns the run result", async () => {
    const fetchMock = databaseReturning(200, runResult);
    const result = await runManualGeneration(
      manual({ headers: { authorization: "Bearer user-jwt" }, body: JSON.stringify({ planId: "00000006-0000-4000-8000-000000000001" }) }),
      { env, fetch: fetchMock },
    );
    expect(result).toEqual({ ok: true, status: 200, data: runResult });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://test-project.supabase.co/rest/v1/rpc/generate_maintenance_jobs");
    expect(init?.headers).toMatchObject({ apikey: "anon-key", Authorization: "Bearer user-jwt" });
    expect(JSON.parse(String(init?.body))).toEqual({ p_plan_id: "00000006-0000-4000-8000-000000000001" });
  });

  it("runs every active plan when the body is empty and never sends a role or business date", async () => {
    const fetchMock = databaseReturning(200, runResult);
    await runManualGeneration(manual({ headers: { authorization: "Bearer user-jwt" } }), { env, fetch: fetchMock });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ p_plan_id: null });
  });

  it("rejects a caller without a session before touching the database", async () => {
    const fetchMock = databaseReturning(200, runResult);
    const result = await runManualGeneration(manual(), { env, fetch: fetchMock });
    expect(result).toMatchObject({ ok: false, status: 401, error: { code: "UNAUTHENTICATED" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an invalid plan id or malformed JSON with 400", async () => {
    const fetchMock = databaseReturning(200, runResult);
    const bad = await runManualGeneration(manual({ headers: { authorization: "Bearer t" }, body: JSON.stringify({ planId: "not-a-uuid" }) }), { env, fetch: fetchMock });
    expect(bad).toMatchObject({ status: 400, error: { code: "VALIDATION_FAILED" } });
    const broken = await runManualGeneration(manual({ headers: { authorization: "Bearer t" }, body: "{" }), { env, fetch: fetchMock });
    expect(broken).toMatchObject({ status: 400, error: { code: "VALIDATION_FAILED" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 403 for a technician and 404 for an unknown plan (decided by the database)", async () => {
    const technician = await runManualGeneration(manual({ headers: { authorization: "Bearer tech" } }), {
      env,
      fetch: databaseReturning(403, { code: "PT403", message: "Only coordinators can generate visits." }),
    });
    expect(technician).toMatchObject({ status: 403, error: { code: "FORBIDDEN" } });
    const unknown = await runManualGeneration(manual({ headers: { authorization: "Bearer c" }, body: JSON.stringify({ planId: "00000006-0000-4000-8000-0000000000ff" }) }), {
      env,
      fetch: databaseReturning(404, { code: "PT404", message: "Maintenance plan not found." }),
    });
    expect(unknown).toMatchObject({ status: 404, error: { code: "NOT_FOUND" } });
  });

  it("fails visibly when the database is unreachable or returns an unexpected shape", async () => {
    const offline = await runManualGeneration(manual({ headers: { authorization: "Bearer c" } }), {
      env,
      fetch: vi.fn<typeof fetch>(async () => {
        throw new Error("network down");
      }),
    });
    expect(offline).toMatchObject({ status: 500, error: { code: "INTERNAL" } });
    const odd = await runManualGeneration(manual({ headers: { authorization: "Bearer c" } }), { env, fetch: databaseReturning(200, { hello: "world" }) });
    expect(odd).toMatchObject({ status: 500, error: { code: "INTERNAL" } });
  });
});

describe("GET /api/cron/maintenance", () => {
  it("runs with the service-role key when the secret matches", async () => {
    const fetchMock = databaseReturning(200, runResult);
    const result = await runCronGeneration(cron("Bearer cron-secret-value"), { env, fetch: fetchMock });
    expect(result).toEqual({ ok: true, status: 200, data: runResult });
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ apikey: "service-key", Authorization: "Bearer service-key" });
  });

  it("rejects a missing or wrong secret without calling the database", async () => {
    const fetchMock = databaseReturning(200, runResult);
    expect(await runCronGeneration(cron(), { env, fetch: fetchMock })).toMatchObject({ status: 401 });
    expect(await runCronGeneration(cron("Bearer guess"), { env, fetch: fetchMock })).toMatchObject({ status: 401 });
    // A user's own token is not the cron secret.
    expect(await runCronGeneration(cron("Bearer anon-key"), { env, fetch: fetchMock })).toMatchObject({ status: 401 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers 500 when the secret or service key is not configured", async () => {
    const fetchMock = databaseReturning(200, runResult);
    expect(await runCronGeneration(cron("Bearer anything"), { env: { ...env, CRON_SECRET: undefined }, fetch: fetchMock })).toMatchObject({ status: 500 });
    expect(await runCronGeneration(cron("Bearer cron-secret-value"), { env: { ...env, SUPABASE_SERVICE_ROLE_KEY: "" }, fetch: fetchMock })).toMatchObject({ status: 500 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

});

describe("route handler", () => {
  it("POST /api/maintenance/generate answers 401 in the contract envelope, never cached", async () => {
    const response = await generateRoute(manual());
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: { code: "UNAUTHENTICATED", message: "Sign in to generate visits." } });
  });
});
