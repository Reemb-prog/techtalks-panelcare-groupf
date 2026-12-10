import type { NextRequest } from "next/server";
import type {
  Component,
  Customer,
  CustomerDetail,
  CustomerListItem,
  Site,
  SolarSystem,
  SystemDetail,
  SystemListItem,
} from "../../../types";
import type { ApiErrorBody, ApiResult, FieldErrors, Paginated, Profile, Role, Uuid } from "../../../types";
import {
  createComponentSchema,
  createCustomerSchema,
  createSiteSchema,
  createSystemSchema,
  customerListQuerySchema,
  parseRequest,
  systemListQuerySchema,
} from "../../validations";

type SupabaseRow = Record<string, unknown>;
type Caller = Profile & { accessToken: string };

const env = (name: string) => process.env[name] ?? process.env[`NEXT_PUBLIC_${name}`];

function failure(code: ApiErrorBody["code"], message: string, fieldErrors?: FieldErrors, status?: number): ApiResult<never> {
  return { ok: false, status: status ?? ({ VALIDATION_FAILED: 400, UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409, INTERNAL: 500 } as const)[code], error: { code, message, ...(fieldErrors ? { fieldErrors } : {}) } };
}

function ok<T>(data: T, status = 200): ApiResult<T> { return { ok: true, status, data }; }

function decodeJwt(token: string): string | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const payload = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { sub?: unknown };
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch { return null; }
}

function tokenFromRequest(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  if (authorization?.toLowerCase().startsWith("bearer ")) return authorization.slice(7).trim() || null;
  const cookie = request.headers.get("cookie") ?? "";
  const match = cookie.match(/(?:^|;\s*)(?:sb-[^=]+-auth-token|sb-access-token)=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

async function supabase<T>(token: string, path: string, init: RequestInit = {}): Promise<{ ok: true; data: T; status: number } | { ok: false; status: number; code?: string; message?: string }> {
  const base = env("SUPABASE_URL");
  const key = env("SUPABASE_ANON_KEY");
  if (!base || !key) return { ok: false, status: 500, message: "The registry service is not configured." };
  try {
    const response = await fetch(`${base.replace(/\/$/, "")}/rest/v1/${path}`, {
      ...init,
      headers: { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
      cache: "no-store",
    });
    const raw = await response.text();
    let data: unknown = null;
    try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
    if (!response.ok) {
      const body = data && typeof data === "object" ? data as SupabaseRow : {};
      return { ok: false, status: response.status, code: typeof body.code === "string" ? body.code : undefined, message: typeof body.message === "string" ? body.message : undefined };
    }
    return { ok: true, status: response.status, data: data as T };
  } catch {
    return { ok: false, status: 500, message: "The registry service could not be reached." };
  }
}

function mapSupabaseError(result: Extract<Awaited<ReturnType<typeof supabase>>, { ok: false }>, fallback = "The registry request failed."): ApiResult<never> {
  if (result.status === 401) return failure("UNAUTHENTICATED", "Your session has expired. Sign in again.", undefined, 401);
  if (result.status === 403) return failure("FORBIDDEN", "You do not have permission to change registry records.", undefined, 403);
  if (result.status === 404) return failure("NOT_FOUND", "The requested registry record was not found.", undefined, 404);
  if (result.status === 409 || result.code === "23505") return failure("CONFLICT", "A registry record with those values already exists.", undefined, 409);
  if (result.code === "23503" || result.code === "23514" || result.code === "23502") return failure("VALIDATION_FAILED", "Some registry fields are invalid.", undefined, 400);
  return failure("INTERNAL", result.message ?? fallback, undefined, 500);
}

async function caller(request: Request): Promise<ApiResult<Caller>> {
  const token = tokenFromRequest(request);
  const userId = token && decodeJwt(token);
  if (!token || !userId) return failure("UNAUTHENTICATED", "Sign in to use the registry.", undefined, 401);
  const profile = await supabase<SupabaseRow[]>(token, `profiles?id=eq.${encodeURIComponent(userId)}&select=id,display_name,email,role,active`);
  if (!profile.ok) return mapSupabaseError(profile, "Your session could not be verified.");
  const row = profile.data[0];
  if (!row || row.active !== true || (row.role !== "coordinator" && row.role !== "technician")) return failure("FORBIDDEN", "Your account is not active for PanelCare.", undefined, 403);
  return ok({ id: String(row.id), displayName: String(row.display_name), email: String(row.email), role: row.role as Role, active: true, accessToken: token });
}

function requireRole(callerResult: ApiResult<Caller>, role: Role): ApiResult<Caller> {
  if (!callerResult.ok) return callerResult;
  return callerResult.data.role === role ? callerResult : failure("FORBIDDEN", "Only coordinators can change registry records.", undefined, 403);
}

const date = (value: unknown): string => String(value ?? "");
const nullable = (value: unknown): string | null => value == null ? null : String(value);
const iso = (value: unknown): string => date(value);

function component(row: SupabaseRow): Component {
  return { id: String(row.id), systemId: String(row.system_id), type: row.type as Component["type"], manufacturer: String(row.manufacturer), model: String(row.model), serialNumber: String(row.serial_number), installedOn: date(row.installed_on), warrantyExpiresOn: nullable(row.warranty_expires_on), status: row.status as Component["status"], replacedComponentId: nullable(row.replaced_component_id), createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) };
}
function system(row: SupabaseRow): SolarSystem {
  return { id: String(row.id), siteId: String(row.site_id), label: String(row.label), capacityKw: Number(row.capacity_kw), installedOn: date(row.installed_on), active: Boolean(row.active), createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) };
}
function site(row: SupabaseRow): Site {
  return { id: String(row.id), customerId: String(row.customer_id), label: String(row.label), addressLine1: String(row.address_line1), addressLine2: nullable(row.address_line2), city: String(row.city), region: nullable(row.region), postalCode: nullable(row.postal_code), country: String(row.country), notes: nullable(row.notes), createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) };
}
function customer(row: SupabaseRow): Customer {
  return { id: String(row.id), displayName: String(row.display_name), contactEmail: nullable(row.contact_email), contactPhone: nullable(row.contact_phone), createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) };
}

function page<T>(items: T[], query: { page?: number; pageSize?: number }, total: number): Paginated<T> {
  const current = query.page ?? 1;
  const size = query.pageSize ?? 20;
  return { items, page: current, pageSize: size, total };
}

function searchParams(request: Request): Record<string, string> { return Object.fromEntries(new URL(request.url).searchParams.entries()); }
export async function listCustomers(request: NextRequest): Promise<ApiResult<Paginated<CustomerListItem>>> {
  const parsed = parseRequest(customerListQuerySchema, searchParams(request));
  if (!parsed.ok) return failure("VALIDATION_FAILED", parsed.error.message, parsed.error.fieldErrors);
  const auth = await caller(request); if (!auth.ok) return auth;
  const { q, sort = "displayName", sortDirection = "asc", page: current = 1, pageSize = 20 } = parsed.data;
  const filters = q ? `&or=(display_name.ilike.*${encodeURIComponent(q)}*,contact_email.ilike.*${encodeURIComponent(q)}*)` : "";
  const response = await supabase<SupabaseRow[]>(auth.data.accessToken, `customers?select=id,display_name,contact_email,contact_phone,created_at,updated_at,sites(id,solar_systems(id))&order=${sort === "displayName" ? "display_name" : "created_at"}.${sortDirection}${filters}`);
  if (!response.ok) return mapSupabaseError(response);
  const all = response.data.map(row => {
    const sites = Array.isArray(row.sites) ? row.sites as SupabaseRow[] : [];
    return { ...customer(row), siteCount: sites.length, systemCount: sites.reduce((count, item) => count + (Array.isArray(item.solar_systems) ? item.solar_systems.length : 0), 0) };
  });
  const start = (current - 1) * pageSize;
  return ok(page(all.slice(start, start + pageSize), parsed.data, all.length));
}

export async function getCustomer(request: NextRequest, id: Uuid): Promise<ApiResult<CustomerDetail>> {
  const auth = await caller(request); if (!auth.ok) return auth;
  const response = await supabase<SupabaseRow[]>(auth.data.accessToken, `customers?id=eq.${encodeURIComponent(id)}&select=id,display_name,contact_email,contact_phone,created_at,updated_at,sites(id,customer_id,label,address_line1,address_line2,city,region,postal_code,country,notes,created_at,updated_at,solar_systems(id,site_id,label,capacity_kw,installed_on,active,created_at,updated_at))`);
  if (!response.ok) return mapSupabaseError(response);
  const row = response.data[0]; if (!row) return failure("NOT_FOUND", "Customer not found.", undefined, 404);
  const result = customer(row);
  const sites = (Array.isArray(row.sites) ? row.sites : []).map((raw) => { const s = raw as SupabaseRow; return { ...site(s), systems: (Array.isArray(s.solar_systems) ? s.solar_systems : []).map(value => system(value as SupabaseRow)) }; });
  return ok({ ...result, sites });
}

export async function createCustomer(request: NextRequest): Promise<ApiResult<Customer>> {
  const input: unknown = await request.json().catch(() => null);
  const parsed = parseRequest(createCustomerSchema, input); if (!parsed.ok) return failure("VALIDATION_FAILED", parsed.error.message, parsed.error.fieldErrors);
  const auth = requireRole(await caller(request), "coordinator"); if (!auth.ok) return auth;
  const response = await supabase<SupabaseRow[]>(auth.data.accessToken, "customers", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify({ display_name: parsed.data.displayName, contact_email: parsed.data.contactEmail ?? null, contact_phone: parsed.data.contactPhone ?? null }) });
  if (!response.ok) return mapSupabaseError(response); const row = response.data[0];
  return row ? ok(customer(row), 201) : failure("INTERNAL", "Customer was saved but could not be loaded.");
}

export async function createSite(request: NextRequest): Promise<ApiResult<Site>> {
  const parsed = parseRequest(createSiteSchema, await request.json().catch(() => null)); if (!parsed.ok) return failure("VALIDATION_FAILED", parsed.error.message, parsed.error.fieldErrors);
  const auth = requireRole(await caller(request), "coordinator"); if (!auth.ok) return auth;
  const value = parsed.data;
  const response = await supabase<SupabaseRow[]>(auth.data.accessToken, "sites", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify({ customer_id: value.customerId, label: value.label, address_line1: value.addressLine1, address_line2: value.addressLine2 ?? null, city: value.city, region: value.region ?? null, postal_code: value.postalCode ?? null, country: value.country, notes: value.notes ?? null }) });
  if (!response.ok) return mapSupabaseError(response); const row = response.data[0]; return row ? ok(site(row), 201) : failure("INTERNAL", "Site was saved but could not be loaded.");
}

export async function listSystems(request: NextRequest): Promise<ApiResult<Paginated<SystemListItem>>> {
  const parsed = parseRequest(systemListQuerySchema, searchParams(request)); if (!parsed.ok) return failure("VALIDATION_FAILED", parsed.error.message, parsed.error.fieldErrors);
  const auth = await caller(request); if (!auth.ok) return auth;
  const { q, customerId, siteId, sortDirection = "asc", page: current = 1, pageSize = 20 } = parsed.data;
  const filters = [siteId && `site_id=eq.${encodeURIComponent(siteId)}`].filter(Boolean).join("&");
  const response = await supabase<SupabaseRow[]>(auth.data.accessToken, `solar_systems?select=id,site_id,label,capacity_kw,installed_on,active,created_at,updated_at,sites!inner(id,label,customer_id,customers!inner(id,display_name)),components(id,status,warranty_expires_on,serial_number)&order=label.${sortDirection}${filters ? `&${filters}` : ""}`);
  if (!response.ok) return mapSupabaseError(response);
  let items = response.data.map(row => {
    const relation = (Array.isArray(row.sites) ? row.sites[0] : row.sites) as SupabaseRow | undefined;
    const account = relation && ((Array.isArray(relation.customers) ? relation.customers[0] : relation.customers) as SupabaseRow | undefined);
    const components = Array.isArray(row.components) ? row.components as SupabaseRow[] : [];
    const active = components.filter(value => value.status === "active");
    const warranties = active.map(value => nullable(value.warranty_expires_on)).filter((value): value is string => Boolean(value)).sort();
    return { ...system(row), siteLabel: String(relation?.label ?? "Unknown site"), customerId: String(relation?.customer_id ?? account?.id ?? ""), customerName: String(account?.display_name ?? "Unknown customer"), activeComponentCount: active.length, nextWarrantyExpiry: warranties[0] ?? null };
  });
  if (customerId) items = items.filter(item => item.customerId === customerId);
  if (q) { const needle = q.toLowerCase(); items = items.filter(item => [item.label, item.customerName, item.siteLabel, ...response.data.flatMap(row => (Array.isArray(row.components) ? row.components : []).map(value => String((value as SupabaseRow).serial_number ?? "")))].some(value => value.toLowerCase().includes(needle))); }
  const start = (current - 1) * pageSize; return ok(page(items.slice(start, start + pageSize), parsed.data, items.length));
}

export async function getSystem(request: NextRequest, id: Uuid): Promise<ApiResult<SystemDetail>> {
  const auth = await caller(request); if (!auth.ok) return auth;
  const response = await supabase<SupabaseRow[]>(auth.data.accessToken, `solar_systems?id=eq.${encodeURIComponent(id)}&select=id,site_id,label,capacity_kw,installed_on,active,created_at,updated_at,sites!inner(id,customer_id,label,address_line1,address_line2,city,region,postal_code,country,notes,created_at,updated_at,customers!inner(id,display_name,contact_email,contact_phone,created_at,updated_at)),components(*),maintenance_plans(*)`);
  if (!response.ok) return mapSupabaseError(response); const row = response.data[0]; if (!row) return failure("NOT_FOUND", "System not found.", undefined, 404);
  const rawSite = (Array.isArray(row.sites) ? row.sites[0] : row.sites) as SupabaseRow;
  const rawCustomer = (Array.isArray(rawSite.customers) ? rawSite.customers[0] : rawSite.customers) as SupabaseRow;
  const plans = (Array.isArray(row.maintenance_plans) ? row.maintenance_plans : []).map(value => {
    const plan = value as SupabaseRow;
    return { id: String(plan.id), systemId: String(plan.system_id), intervalMonths: Number(plan.interval_months), anchorDate: date(plan.anchor_date), timezone: plan.timezone as "Asia/Beirut", status: plan.status as "active" | "paused", revision: Number(plan.revision), version: Number(plan.version), createdAt: iso(plan.created_at), updatedAt: iso(plan.updated_at) };
  });
  return ok({ ...system(row), site: site(rawSite), customer: { id: String(rawCustomer.id), displayName: String(rawCustomer.display_name) }, components: (Array.isArray(row.components) ? row.components : []).map(value => component(value as SupabaseRow)).sort((a, b) => b.installedOn.localeCompare(a.installedOn) || b.createdAt.localeCompare(a.createdAt)), plans });
}

export async function createSystem(request: NextRequest): Promise<ApiResult<SystemDetail>> {
  const parsed = parseRequest(createSystemSchema, await request.json().catch(() => null)); if (!parsed.ok) return failure("VALIDATION_FAILED", parsed.error.message, parsed.error.fieldErrors);
  const auth = requireRole(await caller(request), "coordinator"); if (!auth.ok) return auth;
  const value = parsed.data;
  const response = await supabase<SupabaseRow[]>(auth.data.accessToken, "solar_systems", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify({ site_id: value.siteId, label: value.label, capacity_kw: value.capacityKw, installed_on: value.installedOn, active: true }) });
  if (!response.ok) return mapSupabaseError(response); const created = response.data[0]; if (!created) return failure("INTERNAL", "System was saved but could not be loaded.");
  const systemId = String(created.id);
  for (const input of value.components) {
    const inserted = await supabase<SupabaseRow[]>(auth.data.accessToken, "components", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify({ system_id: systemId, type: input.type, manufacturer: input.manufacturer, model: input.model, serial_number: input.serialNumber, installed_on: input.installedOn, warranty_expires_on: input.warrantyExpiresOn ?? null }) });
    if (!inserted.ok) return mapSupabaseError(inserted, "The system was created, but a component could not be saved.");
  }
  return getSystem(request, systemId);
}

export async function createComponent(request: NextRequest): Promise<ApiResult<Component>> {
  const parsed = parseRequest(createComponentSchema, await request.json().catch(() => null)); if (!parsed.ok) return failure("VALIDATION_FAILED", parsed.error.message, parsed.error.fieldErrors);
  const auth = requireRole(await caller(request), "coordinator"); if (!auth.ok) return auth;
  const value = parsed.data;
  if (value.replacesComponentId) {
    const old = await supabase<SupabaseRow[]>(auth.data.accessToken, `components?id=eq.${encodeURIComponent(value.replacesComponentId)}&select=id,system_id,status`);
    if (!old.ok) return mapSupabaseError(old); const row = old.data[0];
    if (!row || String(row.system_id) !== value.systemId) return failure("VALIDATION_FAILED", "Some fields need attention.", { replacesComponentId: ["Component not found on this system."] });
    if (row.status !== "active") return failure("CONFLICT", "Only an active component can be replaced.", { replacesComponentId: ["Already replaced or retired."] }, 409);
  }
  const response = await supabase<SupabaseRow[]>(auth.data.accessToken, "components", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify({ system_id: value.systemId, type: value.type, manufacturer: value.manufacturer, model: value.model, serial_number: value.serialNumber, installed_on: value.installedOn, warranty_expires_on: value.warrantyExpiresOn ?? null, replaced_component_id: value.replacesComponentId ?? null }) });
  if (!response.ok) return mapSupabaseError(response); const row = response.data[0]; return row ? ok(component(row), 201) : failure("INTERNAL", "Component was saved but could not be loaded.");
}

export function response<T>(result: ApiResult<T>): Response {
  return new Response(JSON.stringify(result.ok ? result.data : { error: result.error }), { status: result.status, headers: { "content-type": "application/json" } });
}
