/**
 * Server-only Supabase helpers for inspections and reports (PC-S2-07). Every call uses the public anon key plus the
 * CALLER'S OWN access token, so RLS and storage policies decide what each user may read or write. No service key.
 */
import type { ApiErrorBody, ApiResult, FieldErrors } from "../../../types";

export type Row = Record<string, unknown>;
export type SupabaseEnv = Record<string, string | undefined>;
export interface SupabaseDeps {
  fetch?: typeof fetch;
  env?: SupabaseEnv;
  now?: () => Date;
}

export const PHOTO_BUCKET = "inspection-photos";
const STATUS = { VALIDATION_FAILED: 400, UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409, INTERNAL: 500 } as const;

export function failure(code: ApiErrorBody["code"], message: string, fieldErrors?: FieldErrors): ApiResult<never> {
  return { ok: false, status: STATUS[code], error: { code, message, ...(fieldErrors ? { fieldErrors } : {}) } };
}
export const ok = <T>(data: T, status = 200): ApiResult<T> => ({ ok: true, status, data });

export function config(deps: SupabaseDeps): { url: string; anonKey: string } | null {
  const env = deps.env ?? process.env;
  const url = (env.NEXT_PUBLIC_SUPABASE_URL ?? env.SUPABASE_URL)?.trim().replace(/\/$/, "");
  const anonKey = (env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? env.SUPABASE_ANON_KEY)?.trim();
  return url && anonKey ? { url, anonKey } : null;
}

/** Bearer header, else the httpOnly `sb-access-token` cookie set by /api/auth/sign-in (PC-S2-02). */
export function accessToken(request: Request): string | null {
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

/** `sub` of a token, only to look up the caller's own profile; Supabase verifies the token on that request. */
export function tokenSubject(token: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { sub?: unknown };
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

export type Rest<T> = { ok: true; status: number; data: T } | { ok: false; status: number; code?: string; message?: string };

/** Calls `<supabase>/<path>` (path starts with `rest/v1/` or `storage/v1/`) as the caller. */
export async function call<T>(deps: SupabaseDeps, token: string, path: string, init: RequestInit = {}): Promise<Rest<T>> {
  const cfg = config(deps);
  if (!cfg) return { ok: false, status: 500, code: "NOT_CONFIGURED" };
  try {
    const response = await (deps.fetch ?? fetch)(`${cfg.url}/${path}`, {
      ...init,
      headers: { apikey: cfg.anonKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers as Record<string, string> | undefined) },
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
      const code = typeof record.code === "string" ? record.code : typeof record.statusCode === "string" ? record.statusCode : undefined;
      return { ok: false, status: response.status, code, message: typeof record.message === "string" ? record.message : undefined };
    }
    return { ok: true, status: response.status, data: body as T };
  } catch {
    return { ok: false, status: 503 };
  }
}

/** Maps PostgREST/Storage failures to the contract envelope. Database text is never passed through. */
export function mapError(result: { status: number; code?: string }, notFound = "Not found."): ApiResult<never> {
  const { status, code } = result;
  if (status === 401 || code?.startsWith("PGRST3")) return failure("UNAUTHENTICATED", "Your session has expired. Sign in again.");
  if (code === "PT404") return failure("NOT_FOUND", notFound);
  if (status === 403 || code === "42501" || code === "PT403") return failure("FORBIDDEN", "You do not have permission to do this.");
  if (code === "PT409" || code === "23505") return failure("CONFLICT", "This visit changed in the meantime. Reload it and try again.");
  if (code === "PT400" || code === "23514" || code === "22P02") return failure("VALIDATION_FAILED", "Some fields need attention.");
  if (status === 404) return failure("NOT_FOUND", notFound);
  if (code === "NOT_CONFIGURED") return failure("INTERNAL", "This service is not configured on the server.");
  return failure("INTERNAL", "Something went wrong on our side. Try again.");
}

export type CallerRole = "coordinator" | "technician";
export interface Caller {
  token: string;
  userId: string;
  role: CallerRole;
  displayName: string;
}

/** The caller's active profile. The role comes from the database, never from the request. */
export async function requireCaller(request: Request, deps: SupabaseDeps): Promise<ApiResult<Caller>> {
  const token = accessToken(request);
  const userId = token ? tokenSubject(token) : null;
  if (!token || !userId) return failure("UNAUTHENTICATED", "Sign in to continue.");
  const profile = await call<Row[]>(deps, token, `rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=role,active,display_name`);
  if (!profile.ok) return mapError(profile);
  const row = profile.data?.[0];
  if (!row || row.active !== true || (row.role !== "coordinator" && row.role !== "technician")) {
    return failure("FORBIDDEN", "This account does not have PanelCare access.");
  }
  return ok({ token, userId, role: row.role, displayName: String(row.display_name) });
}

export async function readJson(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; error: ApiResult<never> }> {
  try {
    return { ok: true, value: await request.json() };
  } catch {
    return { ok: false, error: failure("VALIDATION_FAILED", "Some fields need attention.", { _form: ["The request body is not valid JSON."] }) };
  }
}

export function toResponse<T>(result: ApiResult<T>): Response {
  return Response.json(result.ok ? result.data : { error: result.error }, { status: result.status, headers: { "Cache-Control": "no-store" } });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: string) => UUID.test(value);
