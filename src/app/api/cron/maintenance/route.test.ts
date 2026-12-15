// Route-level wiring for the Vercel cron (PC-S3-08). The secret check, service-key use and error mapping are unit
// tested against runCronGeneration in src/__tests__/scheduler/scheduler.test.ts; this file proves the deployed route
// reads the real process env, answers in the contract shape and that vercel.json points at it.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as route from "./route";

const runResult = {
  runId: "0000aaaa-0000-4000-8000-000000000002",
  businessDate: "2026-12-15",
  windowEnd: "2027-03-15",
  inserted: 2,
  skipped: 5,
  cancelled: 0,
  conflicts: [],
  failed: 0,
  ranAt: "2026-12-15T03:00:00.000Z",
};

const call = (authorization?: string) =>
  route.GET(new Request("https://demo.example/api/cron/maintenance", { headers: authorization ? { authorization } : {} }));

let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://demo-project.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key-test");
  vi.stubEnv("CRON_SECRET", "a-long-random-cron-secret-for-tests");
  fetchMock = vi.fn<typeof fetch>(async () => Response.json(runResult));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /api/cron/maintenance", () => {
  it("runs every active plan with the service key when Vercel sends the secret", async () => {
    const response = await call("Bearer a-long-random-cron-secret-for-tests");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(runResult);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://demo-project.supabase.co/rest/v1/rpc/generate_maintenance_jobs");
    expect(new Headers(init?.headers).get("apikey")).toBe("service-key-test");
    expect(JSON.parse(String(init?.body))).toEqual({ p_plan_id: null });
  });

  it("refuses a missing or wrong secret without touching the database", async () => {
    for (const header of [undefined, "Bearer wrong", "a-long-random-cron-secret-for-tests"]) {
      const response = await call(header);
      expect(response.status).toBe(401);
      expect((await response.json()).error.code).toBe("UNAUTHENTICATED");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails closed when the deployment is missing its cron env, never echoing secrets", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const response = await call("Bearer anything");
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).toContain("not configured");
    expect(text).not.toContain("service-key-test");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("exposes GET only", () => {
    expect(Object.keys(route).filter((key) => /^[A-Z]+$/.test(key))).toEqual(["GET"]);
    expect(route.dynamic).toBe("force-dynamic");
  });
});

describe("vercel.json", () => {
  it("schedules exactly one daily cron at an existing route", () => {
    const config = JSON.parse(readFileSync(path.join(process.cwd(), "vercel.json"), "utf8"));
    expect(config.crons).toEqual([{ path: "/api/cron/maintenance", schedule: "0 3 * * *" }]);
    expect(existsSync(path.join(process.cwd(), "src/app/api/cron/maintenance/route.ts"))).toBe(true);
  });
});
