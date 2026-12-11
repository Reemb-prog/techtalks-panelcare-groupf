import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createComponent, createSite, listCustomers } from "../../lib/services/registry/service";

const userId = "00000000-0000-4000-8000-000000000001";
const token = `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify({ sub: userId })).toString("base64url")}.x`;
const request = (url: string, init: RequestInit = {}) => new NextRequest(`http://localhost${url}`, { method: init.method, body: init.body, headers: { authorization: `Bearer ${token}`, ...(init.headers instanceof Headers ? Object.fromEntries(init.headers.entries()) : init.headers ?? {}) } });
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

afterEach(() => vi.restoreAllMocks());

describe("registry service", () => {
  it("maps a paginated customer response and nested counts", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(json([{ id: userId, display_name: "Coordinator", email: "c@example.com", role: "coordinator", active: true }])).mockResolvedValueOnce(json([{
      id: "00000000-0000-4000-8000-000000000010", display_name: "Cedar Home", contact_email: "owner@example.com", contact_phone: null,
      created_at: "2026-12-10T00:00:00Z", updated_at: "2026-12-10T00:00:00Z", sites: [{ id: "site", solar_systems: [{ id: "system" }] }],
    }]));
    const result = await listCustomers(request("/api/customers?page=1&pageSize=20"));
    expect(result).toMatchObject({ ok: true, data: { total: 1, items: [{ displayName: "Cedar Home", siteCount: 1, systemCount: 1 }] } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects invalid input before contacting the database", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const result = await createSite(request("/api/sites", { method: "POST", body: JSON.stringify({ customerId: "bad", label: "" }) }));
    expect(result).toMatchObject({ ok: false, status: 400, error: { code: "VALIDATION_FAILED" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("denies technician writes from the server-derived profile role", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(json([{ id: userId, display_name: "Tech", email: "t@example.com", role: "technician", active: true }]));
    const result = await createSite(request("/api/sites", { method: "POST", body: JSON.stringify({ customerId: "00000000-0000-4000-8000-000000000010", label: "Roof", addressLine1: "1 Main", city: "Beirut", country: "LB" }) }));
    expect(result).toMatchObject({ ok: false, status: 403, error: { code: "FORBIDDEN" } });
  });

  it("rejects a replacement from another system before insert", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(json([{ id: userId, display_name: "Coordinator", email: "c@example.com", role: "coordinator", active: true }])).mockResolvedValueOnce(json([{ id: "old", system_id: "other-system", status: "active" }]));
    const result = await createComponent(request("/api/components", { method: "POST", body: JSON.stringify({ systemId: "00000000-0000-4000-8000-000000000020", replacesComponentId: "00000000-0000-4000-8000-000000000030", type: "inverter", manufacturer: "A", model: "B", serialNumber: "new-1", installedOn: "2026-12-10" }) }));
    expect(result).toMatchObject({ ok: false, status: 400, error: { fieldErrors: { replacesComponentId: ["Component not found on this system."] } } });
  });

  it("maps a duplicate serial response to a safe conflict", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(json([{ id: userId, display_name: "Coordinator", email: "c@example.com", role: "coordinator", active: true }])).mockResolvedValueOnce(json({ code: "23505", message: "duplicate key" }, 409));
    const result = await createComponent(request("/api/components", { method: "POST", body: JSON.stringify({ systemId: "00000000-0000-4000-8000-000000000020", type: "inverter", manufacturer: "A", model: "B", serialNumber: "existing", installedOn: "2026-12-10" }) }));
    expect(result).toMatchObject({ ok: false, status: 409, error: { code: "CONFLICT", message: "A registry record with those values already exists." } });
  });
});
