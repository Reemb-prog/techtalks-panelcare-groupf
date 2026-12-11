/**
 * Dispatch service (PC-S2-06): job lists, job actions and the technician list, through PostgREST with the CALLER'S
 * OWN token. Three layers decide what is allowed:
 *  1. this handler applies the approved state machine (evaluateTransition) for clear error semantics;
 *  2. RLS: coordinators read/update all jobs, technicians only their own;
 *  3. the guard_job_update trigger re-checks every transition and limits technicians to starting their own job.
 * Stale edits are caught by `version=eq.<expectedVersion>` in the same UPDATE. Completion is not here: it is
 * POST /api/jobs/:id/complete (PC-S2-07 service).
 */
import type { ApiErrorBody, ApiResult, FieldErrors, IsoDate, JobListItem, JobStatus, Paginated, Role, TechnicianSummary } from "../../../types";
import { DEFAULT_PAGE_SIZE, JOB_STATUSES } from "../../../types";
import { businessToday, jobListQuerySchema, jobPatchSchema, parseRequest } from "../../validations";
import { evaluateTransition } from "../../validations/job-status";

type Row = Record<string, unknown>;
export interface DispatchDeps {
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
  now?: () => Date;
}

const STATUS = { VALIDATION_FAILED: 400, UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409, INTERNAL: 500 } as const;
const JOB_SELECT =
  "id,plan_id,system_id,scheduled_date,technician_id,status,version,last_change_reason,completed_at,created_at,updated_at," +
  "solar_systems(label,sites(label,city,customers(display_name))),profiles(display_name),service_reports(id)";
/** Upper bound when a text search has to run after the read. */
const SEARCH_LIMIT = 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function failure(code: ApiErrorBody["code"], message: string, fieldErrors?: FieldErrors): ApiResult<never> {
  return { ok: false, status: STATUS[code], error: { code, message, ...(fieldErrors ? { fieldErrors } : {}) } };
}
const ok = <T>(data: T, status = 200): ApiResult<T> => ({ ok: true, status, data });

function accessToken(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  if (authorization?.toLowerCase().startsWith("bearer ")) return authorization.slice(7).trim() || null;
  const match = (request.headers.get("cookie") ?? "").match(/(?:^|;\s*)(?:sb-access-token|sb-[^=]+-auth-token)=([^;]+)/);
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

type Rest<T> = { ok: true; status: number; data: T; total: number | null } | { ok: false; status: number; code?: string; message?: string };

async function rest<T>(deps: DispatchDeps, token: string, path: string, init: RequestInit = {}): Promise<Rest<T>> {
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
      const record = body && typeof body === "object" ? (body as Row) : {};
      return { ok: false, status: response.status, code: typeof record.code === "string" ? record.code : undefined, message: typeof record.message === "string" ? record.message : undefined };
    }
    // Content-Range: "0-19/57" when Prefer: count=exact was sent.
    const range = response.headers.get("content-range");
    const total = range && /\/(\d+)$/.test(range) ? Number(/\/(\d+)$/.exec(range)![1]) : null;
    return { ok: true, status: response.status, data: body as T, total };
  } catch {
    return { ok: false, status: 503 };
  }
}

/** PostgREST/database failure → contract envelope, never passing database text through. */
export function mapDispatchError(result: { status: number; code?: string; message?: string }): ApiResult<never> {
  const { status, code, message } = result;
  if (status === 401 || code?.startsWith("PGRST3")) return failure("UNAUTHENTICATED", "Your session has expired. Sign in again.");
  if (status === 403 || code === "42501" || code === "PT403") return failure("FORBIDDEN", "You do not have permission to change this job.");
  if (code === "23505") return failure("CONFLICT", "This plan already has a visit on that date.", { scheduledDate: ["Date already used by this plan."] });
  if (code === "PT409") return failure("CONFLICT", "This job can no longer be changed that way. Reload it to see its status.");
  if (code === "PT400" && /technician/i.test(message ?? "")) return failure("VALIDATION_FAILED", "Some fields need attention.", { technicianId: ["Choose an active technician."] });
  if (code === "PT400" || code === "23514" || code === "22P02" || code === "22007") return failure("VALIDATION_FAILED", "Some fields need attention.");
  if (code === "NOT_CONFIGURED") return failure("INTERNAL", "Dispatch is not configured on the server.");
  return failure("INTERNAL", "Dispatch is unavailable right now. Try again.");
}

interface Caller {
  token: string;
  userId: string;
  role: Role;
}

async function requireCaller(request: Request, deps: DispatchDeps): Promise<ApiResult<Caller>> {
  const token = accessToken(request);
  const userId = token ? tokenSubject(token) : null;
  if (!token || !userId) return failure("UNAUTHENTICATED", "Sign in to continue.");
  const profile = await rest<Row[]>(deps, token, `profiles?id=eq.${encodeURIComponent(userId)}&select=role,active`);
  if (!profile.ok) return mapDispatchError(profile);
  const row = profile.data?.[0];
  if (!row || row.active !== true || (row.role !== "coordinator" && row.role !== "technician")) {
    return failure("FORBIDDEN", "This account does not have PanelCare access.");
  }
  return ok({ token, userId, role: row.role as Role });
}

const one = (value: unknown): Row => (Array.isArray(value) ? ((value[0] as Row) ?? {}) : ((value as Row) ?? {}));

export function toJobListItem(row: Row): JobListItem {
  const system = one(row.solar_systems);
  const site = one(system.sites);
  const customer = one(site.customers);
  const technician = one(row.profiles);
  const report = one(row.service_reports);
  return {
    id: String(row.id),
    planId: String(row.plan_id),
    systemId: String(row.system_id),
    scheduledDate: String(row.scheduled_date),
    technicianId: row.technician_id == null ? null : String(row.technician_id),
    status: row.status as JobStatus,
    version: Number(row.version),
    lastChangeReason: row.last_change_reason == null ? null : String(row.last_change_reason),
    completedAt: row.completed_at == null ? null : String(row.completed_at),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    systemLabel: typeof system.label === "string" ? system.label : "Unknown system",
    siteLabel: typeof site.label === "string" ? site.label : "Unknown site",
    city: typeof site.city === "string" ? site.city : "",
    customerName: typeof customer.display_name === "string" ? customer.display_name : "Unknown customer",
    technicianName: typeof technician.display_name === "string" ? technician.display_name : null,
    reportId: typeof report.id === "string" ? report.id : null,
  };
}

/** Reads `status` (repeatable or comma separated) and the other filters from the URL. */
function queryFromUrl(url: URL): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  const statuses: string[] = [];
  for (const [key, value] of url.searchParams) {
    if (key === "status") statuses.push(...value.split(",").map((item) => item.trim()).filter(Boolean));
    else params[key] = value;
  }
  if (statuses.length) params.status = statuses;
  return params;
}

/** GET /api/jobs. Technicians always get only their own jobs, whatever filters they send. */
export async function listJobs(request: Request, deps: DispatchDeps = {}): Promise<ApiResult<Paginated<JobListItem>>> {
  const caller = await requireCaller(request, deps);
  if (!caller.ok) return caller;
  const parsed = parseRequest(jobListQuerySchema, queryFromUrl(new URL(request.url)));
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  const { status, from, to, technicianId, planId, q, sortDirection = "asc", page = 1, pageSize = DEFAULT_PAGE_SIZE } = parsed.data;

  const filters: string[] = [];
  if (caller.data.role === "technician") filters.push(`technician_id=eq.${caller.data.userId}`);
  else if (technicianId === "unassigned") filters.push("technician_id=is.null");
  else if (technicianId) filters.push(`technician_id=eq.${technicianId}`);
  if (status?.length) filters.push(`status=in.(${status.filter((value) => (JOB_STATUSES as readonly string[]).includes(value)).join(",")})`);
  if (from) filters.push(`scheduled_date=gte.${from}`);
  if (to) filters.push(`scheduled_date=lte.${to}`);
  if (planId) filters.push(`plan_id=eq.${planId}`);
  const order = `order=scheduled_date.${sortDirection},id.asc`;
  const base = `maintenance_jobs?select=${JOB_SELECT}${filters.length ? `&${filters.join("&")}` : ""}&${order}`;

  if (!q) {
    const result = await rest<Row[]>(deps, caller.data.token, `${base}&offset=${(page - 1) * pageSize}&limit=${pageSize}`, { headers: { Prefer: "count=exact" } });
    if (!result.ok) return mapDispatchError(result);
    const items = (result.data ?? []).map(toJobListItem);
    return ok({ items, page, pageSize, total: result.total ?? items.length });
  }
  // Text search spans customer, site, system and city labels from joined tables, so it runs after the read.
  const result = await rest<Row[]>(deps, caller.data.token, `${base}&limit=${SEARCH_LIMIT}`);
  if (!result.ok) return mapDispatchError(result);
  const needle = q.toLowerCase();
  const matches = (result.data ?? [])
    .map(toJobListItem)
    .filter((item) => [item.customerName, item.siteLabel, item.systemLabel, item.city].some((value) => value.toLowerCase().includes(needle)));
  const start = (page - 1) * pageSize;
  return ok({ items: matches.slice(start, start + pageSize), page, pageSize, total: matches.length });
}

async function readJob(deps: DispatchDeps, token: string, id: string): Promise<ApiResult<JobListItem>> {
  const result = await rest<Row[]>(deps, token, `maintenance_jobs?id=eq.${id}&select=${JOB_SELECT}`);
  if (!result.ok) return mapDispatchError(result);
  const row = result.data?.[0];
  return row ? ok(toJobListItem(row)) : failure("NOT_FOUND", "Job not found.");
}

/** GET /api/jobs/:id. A job the caller may not see is 404, never 403. */
export async function getJob(request: Request, id: string, deps: DispatchDeps = {}): Promise<ApiResult<JobListItem>> {
  const caller = await requireCaller(request, deps);
  if (!caller.ok) return caller;
  if (!UUID.test(id)) return failure("NOT_FOUND", "Job not found.");
  const job = await readJob(deps, caller.data.token, id);
  if (job.ok && caller.data.role === "technician" && job.data.technicianId !== caller.data.userId) return failure("NOT_FOUND", "Job not found.");
  return job;
}

/** PATCH /api/jobs/:id: one explicit action per request, guarded by expectedVersion. */
export async function updateJob(request: Request, id: string, deps: DispatchDeps = {}): Promise<ApiResult<JobListItem>> {
  const caller = await requireCaller(request, deps);
  if (!caller.ok) return caller;
  if (!UUID.test(id)) return failure("NOT_FOUND", "Job not found.");
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return failure("VALIDATION_FAILED", "Some fields need attention.", { _form: ["The request body is not valid JSON."] });
  }
  const parsed = parseRequest(jobPatchSchema, input);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  const patch = parsed.data;

  const current = await readJob(deps, caller.data.token, id);
  if (!current.ok) return current;
  const job = current.data;
  const reason = "reason" in patch ? patch.reason : undefined;
  const outcome = evaluateTransition({ role: caller.data.role, userId: caller.data.userId }, job, patch.action, reason);
  if (!outcome.ok) return failure(outcome.code, outcome.message);
  if (job.version !== patch.expectedVersion) return failure("CONFLICT", "This job was changed by someone else. Reload and try again.");

  const changes: Row = { status: outcome.next };
  switch (patch.action) {
    case "assign":
      changes.technician_id = patch.technicianId;
      break;
    case "unassign":
      changes.technician_id = null;
      break;
    case "reschedule": {
      const today: IsoDate = businessToday((deps.now ?? (() => new Date()))(), "Asia/Beirut");
      if (patch.scheduledDate < today) return failure("VALIDATION_FAILED", "Some fields need attention.", { scheduledDate: ["Choose today or a later date."] });
      changes.scheduled_date = patch.scheduledDate;
      changes.last_change_reason = patch.reason;
      break;
    }
    case "cancel":
      // Cancelling releases the technician so the occurrence can later be reactivated (only unassigned jobs can be).
      changes.technician_id = null;
      changes.last_change_reason = patch.reason;
      break;
    case "reactivate":
      changes.last_change_reason = patch.reason;
      break;
    case "start":
      break;
  }

  const updated = await rest<Row[]>(deps, caller.data.token, `maintenance_jobs?id=eq.${id}&version=eq.${patch.expectedVersion}&select=id`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify(changes),
  });
  if (!updated.ok) return mapDispatchError(updated);
  if (!updated.data?.length) return failure("CONFLICT", "This job was changed by someone else. Reload and try again.");
  return readJob(deps, caller.data.token, id);
}

/** GET /api/technicians: coordinators only, for assignment. */
export async function listTechnicians(request: Request, deps: DispatchDeps = {}): Promise<ApiResult<TechnicianSummary[]>> {
  const caller = await requireCaller(request, deps);
  if (!caller.ok) return caller;
  if (caller.data.role !== "coordinator") return failure("FORBIDDEN", "Only coordinators can assign technicians.");
  const result = await rest<Row[]>(deps, caller.data.token, "profiles?role=eq.technician&select=id,display_name,active&order=display_name.asc");
  if (!result.ok) return mapDispatchError(result);
  return ok((result.data ?? []).map((row) => ({ id: String(row.id), displayName: String(row.display_name), active: row.active === true })));
}

export function toResponse<T>(result: ApiResult<T>): Response {
  return Response.json(result.ok ? result.data : { error: result.error }, { status: result.status, headers: { "Cache-Control": "no-store" } });
}
