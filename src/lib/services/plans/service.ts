/**
 * Maintenance plan service (PC-S2-04): list, read, create, edit, pause and resume plans through PostgREST with the
 * caller's own Supabase token. Defence in depth:
 *  - the handler checks the caller's profile and refuses non-coordinators with 403 before touching plans;
 *  - RLS on public.maintenance_plans allows only coordinators to read, insert and update;
 *  - the guard_plan_update trigger bumps version/revision and forbids moving a plan to another system.
 * Stale edits are detected with `version=eq.<expectedVersion>` in the same UPDATE, so there is no read-then-write race.
 * The business date for `nextOccurrence` is computed on the server in the plan's timezone; clients never send it.
 */
import type { ApiErrorBody, ApiResult, FieldErrors, IsoDate, MaintenancePlan, Paginated, PlanListItem, Role } from "../../../types";
import { DEFAULT_PAGE_SIZE } from "../../../types";
import { nextOccurrence } from "../../adapters/maintenance/recurrence";
import { businessToday, createPlanSchema, parseRequest, planListQuerySchema, updatePlanSchema, uuidSchema } from "../../validations";


type Row = Record<string, unknown>;
export type PlanEnv = Record<string, string | undefined>;
export interface PlanDeps {
  fetch?: typeof fetch;
  env?: PlanEnv;
  now?: () => Date;
}

const STATUS = { VALIDATION_FAILED: 400, UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409, INTERNAL: 500 } as const;
const PLAN_COLUMNS = "id,system_id,interval_months,anchor_date,timezone,status,revision,version,created_at,updated_at";
const LIST_SELECT = `${PLAN_COLUMNS},solar_systems(label,sites(label,customers(display_name)))`;

function failure(code: ApiErrorBody["code"], message: string, fieldErrors?: FieldErrors): ApiResult<never> {
  return { ok: false, status: STATUS[code], error: { code, message, ...(fieldErrors ? { fieldErrors } : {}) } };
}
const ok = <T>(data: T, status = 200): ApiResult<T> => ({ ok: true, status, data });

function accessToken(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  if (authorization?.toLowerCase().startsWith("bearer ")) return authorization.slice(7).trim() || null;
  const match = (request.headers.get("cookie") ?? "").match(/(?:^|;\s*)sb-access-token=([^;]+)/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]) || null;
  } catch {
    return null;
  }
}

function tokenSubject(token: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { sub?: unknown };
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

type Rest<T> = { ok: true; status: number; data: T; headers: Headers } | { ok: false; status: number; code?: string };

async function rest<T>(deps: PlanDeps, token: string, path: string, init: RequestInit = {}): Promise<Rest<T>> {
  const env = deps.env ?? process.env;
  const base = (env.NEXT_PUBLIC_SUPABASE_URL ?? env.SUPABASE_URL)?.trim().replace(/\/$/, "");
  const key = (env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? env.SUPABASE_ANON_KEY)?.trim();
  if (!base || !key) return { ok: false, status: 500, code: "NOT_CONFIGURED" };
  try {
    const response = await (deps.fetch ?? fetch)(`${base}/rest/v1/${path}`, {
      ...init,
      headers: { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers as Record<string, string> | undefined) },
      cache: "no-store",
    });
    const text = await response.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (!response.ok) {
      const code = body && typeof body === "object" && typeof (body as Row).code === "string" ? String((body as Row).code) : undefined;
      return { ok: false, status: response.status, code };
    }
    return { ok: true, status: response.status, data: body as T, headers: response.headers };
  } catch {
    return { ok: false, status: 503 };
  }
}

/** Maps a PostgREST failure to the contract envelope without leaking database text. */
export function mapRestError(result: { status: number; code?: string }): ApiResult<never> {
  const { status, code } = result;
  if (status === 401 || code?.startsWith("PGRST3")) return failure("UNAUTHENTICATED", "Your session has expired. Sign in again.");
  if (status === 403 || code === "42501" || code === "PT403") return failure("FORBIDDEN", "Only coordinators can manage maintenance plans.");
  if (code === "PT409" || code === "23505") return failure("CONFLICT", "This plan was changed by someone else. Reload and try again.");
  if (code === "23503") return failure("VALIDATION_FAILED", "Some fields need attention.", { systemId: ["System not found."] });
  if (code === "23514" || code === "22007" || code === "22008" || code === "22P02" || code === "PT400") {
    return failure("VALIDATION_FAILED", "Some fields need attention.");
  }
  if (code === "NOT_CONFIGURED") return failure("INTERNAL", "Maintenance plans are not configured on the server.");
  return failure("INTERNAL", "Maintenance plans are unavailable right now. Try again.");
}

/** The caller must be an active coordinator. The role comes from the database, never from the request. */
async function requireCoordinator(request: Request, deps: PlanDeps): Promise<ApiResult<string>> {
  const token = accessToken(request);
  const userId = token ? tokenSubject(token) : null;
  if (!token || !userId) return failure("UNAUTHENTICATED", "Sign in to continue.");
  const profile = await rest<Row[]>(deps, token, `profiles?id=eq.${encodeURIComponent(userId)}&select=role,active`);
  if (!profile.ok) return mapRestError(profile);
  const row = profile.data?.[0];
  if (!row || row.active !== true) return failure("FORBIDDEN", "This account does not have PanelCare access.");
  if ((row.role as Role) !== "coordinator") return failure("FORBIDDEN", "Only coordinators can manage maintenance plans.");
  return ok(token);
}

export function toPlan(row: Row): MaintenancePlan {
  return {
    id: String(row.id),
    systemId: String(row.system_id),
    intervalMonths: Number(row.interval_months),
    anchorDate: String(row.anchor_date),
    timezone: row.timezone as MaintenancePlan["timezone"],
    status: row.status as MaintenancePlan["status"],
    revision: Number(row.revision),
    version: Number(row.version),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function toListItem(row: Row, today: IsoDate): PlanListItem {
  const plan = toPlan(row);
  const system = (row.solar_systems ?? {}) as Row;
  const site = (system.sites ?? {}) as Row;
  const customer = (site.customers ?? {}) as Row;
  return {
    ...plan,
    systemLabel: typeof system.label === "string" ? system.label : "Unknown system",
    siteLabel: typeof site.label === "string" ? site.label : "Unknown site",
    customerName: typeof customer.display_name === "string" ? customer.display_name : "Unknown customer",
    nextOccurrence: plan.status === "active" ? nextOccurrence(plan, today) : null,
  };
}

const today = (deps: PlanDeps): IsoDate => businessToday((deps.now ?? (() => new Date()))(), "Asia/Beirut");

async function readJson(request: Request): Promise<{ ok: true; value: unknown } | { ok: false }> {
  try {
    return { ok: true, value: await request.json() };
  } catch {
    return { ok: false };
  }
}
const badJson = () => failure("VALIDATION_FAILED", "Some fields need attention.", { _form: ["The request body is not valid JSON."] });

function validId(id: string): ApiResult<never> | null {
  return uuidSchema.safeParse(id).success ? null : failure("NOT_FOUND", "Maintenance plan not found.");
}

/** GET /api/maintenance-plans. Plans are few (one per system), so search, sort and paging run after one read. */
export async function listPlans(request: Request, deps: PlanDeps = {}): Promise<ApiResult<Paginated<PlanListItem>>> {
  const auth = await requireCoordinator(request, deps);
  if (!auth.ok) return auth;
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const parsed = parseRequest(planListQuerySchema, params);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  const { systemId, status, q, sortDirection = "asc", page = 1, pageSize = DEFAULT_PAGE_SIZE } = parsed.data;
  const filters = [systemId ? `system_id=eq.${systemId}` : "", status ? `status=eq.${status}` : ""].filter(Boolean).join("&");
  const result = await rest<Row[]>(deps, auth.data, `maintenance_plans?select=${LIST_SELECT}${filters ? `&${filters}` : ""}`);
  if (!result.ok) return mapRestError(result);
  const day = today(deps);
  const needle = q?.toLowerCase();
  const items = (result.data ?? [])
    .map((row) => toListItem(row, day))
    .filter((item) => !needle || `${item.systemLabel} ${item.siteLabel} ${item.customerName}`.toLowerCase().includes(needle))
    .sort((a, b) => (sortDirection === "asc" ? 1 : -1) * a.customerName.localeCompare(b.customerName));
  const start = (page - 1) * pageSize;
  return ok({ items: items.slice(start, start + pageSize), page, pageSize, total: items.length });
}

/** GET /api/maintenance-plans/:id */
export async function getPlan(request: Request, id: string, deps: PlanDeps = {}): Promise<ApiResult<MaintenancePlan>> {
  const auth = await requireCoordinator(request, deps);
  if (!auth.ok) return auth;
  const invalid = validId(id);
  if (invalid) return invalid;
  const result = await rest<Row[]>(deps, auth.data, `maintenance_plans?id=eq.${id}&select=${PLAN_COLUMNS}`);
  if (!result.ok) return mapRestError(result);
  const row = result.data?.[0];
  return row ? ok(toPlan(row)) : failure("NOT_FOUND", "Maintenance plan not found.");
}

/** POST /api/maintenance-plans. Version and revision start at 1 (database defaults); the client cannot set them. */
export async function createPlan(request: Request, deps: PlanDeps = {}): Promise<ApiResult<MaintenancePlan>> {
  const auth = await requireCoordinator(request, deps);
  if (!auth.ok) return auth;
  const body = await readJson(request);
  if (!body.ok) return badJson();
  const parsed = parseRequest(createPlanSchema, body.value);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  const { systemId, intervalMonths, anchorDate, timezone } = parsed.data;
  const system = await rest<Row[]>(deps, auth.data, `solar_systems?id=eq.${systemId}&select=id,active`);
  if (!system.ok) return mapRestError(system);
  if (!system.data?.[0]) return failure("VALIDATION_FAILED", "Some fields need attention.", { systemId: ["System not found."] });
  if (system.data[0].active !== true) return failure("VALIDATION_FAILED", "Some fields need attention.", { systemId: ["This system is inactive."] });
  const result = await rest<Row[]>(deps, auth.data, `maintenance_plans?select=${PLAN_COLUMNS}`, {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ system_id: systemId, interval_months: intervalMonths, anchor_date: anchorDate, timezone }),
  });
  if (!result.ok) return mapRestError(result);
  const row = result.data?.[0];
  return row ? ok(toPlan(row), 201) : failure("INTERNAL", "The plan could not be saved. Try again.");
}

/** PATCH /api/maintenance-plans/:id: schedule edit and/or pause/resume, guarded by expectedVersion. */
export async function updatePlan(request: Request, id: string, deps: PlanDeps = {}): Promise<ApiResult<MaintenancePlan>> {
  const auth = await requireCoordinator(request, deps);
  if (!auth.ok) return auth;
  const invalid = validId(id);
  if (invalid) return invalid;
  const body = await readJson(request);
  if (!body.ok) return badJson();
  const parsed = parseRequest(updatePlanSchema, body.value);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  const { expectedVersion, intervalMonths, anchorDate, status } = parsed.data;
  const changes: Row = {};
  if (intervalMonths !== undefined) changes.interval_months = intervalMonths;
  if (anchorDate !== undefined) changes.anchor_date = anchorDate;
  if (status !== undefined) changes.status = status;

  // One statement: the version check and the write cannot be separated by another edit.
  const result = await rest<Row[]>(deps, auth.data, `maintenance_plans?id=eq.${id}&version=eq.${expectedVersion}&select=${PLAN_COLUMNS}`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify(changes),
  });
  if (!result.ok) return mapRestError(result);
  const row = result.data?.[0];
  if (row) return ok(toPlan(row));
  // Nothing updated: either the plan does not exist or the version moved on.
  const exists = await rest<Row[]>(deps, auth.data, `maintenance_plans?id=eq.${id}&select=id`);
  if (!exists.ok) return mapRestError(exists);
  return exists.data?.[0]
    ? failure("CONFLICT", "This plan was changed by someone else. Reload and try again.")
    : failure("NOT_FOUND", "Maintenance plan not found.");
}

export function toResponse<T>(result: ApiResult<T>): Response {
  return Response.json(result.ok ? result.data : { error: result.error }, { status: result.status, headers: { "Cache-Control": "no-store" } });
}
