/**
 * Server-only entry points for the maintenance scheduler (PC-S2-05).
 *
 * The work itself happens in ONE database transaction: public.generate_maintenance_jobs
 * (supabase/migrations/20261211095330_scheduler.sql). This module only authenticates the caller,
 * validates the request and maps the result to the contract envelope.
 *
 * - Manual run (POST /api/maintenance/generate): calls the database with the caller's own token, so the
 *   database decides the role (coordinators only). The client never sends its role or the business date.
 * - Cron run (GET /api/cron/maintenance, route added by PC-S3-08): requires `Authorization: Bearer <CRON_SECRET>`; calls the database
 *   with the server-only service-role key. That key is never read from the request or sent to a browser.
 */
import { timingSafeEqual } from "node:crypto";
import type { ApiErrorBody, ApiResult, GenerationRunResult } from "../../types";
import { HTTP_STATUS_BY_ERROR_CODE } from "../../types";
import { generateJobsSchema, parseRequest } from "../validations";

export type SchedulerEnv = Record<string, string | undefined>;

export interface SchedulerDeps {
  fetch?: typeof fetch;
  env?: SchedulerEnv;
}

const RPC_PATH = "/rest/v1/rpc/generate_maintenance_jobs";

function failure(code: ApiErrorBody["code"], message: string, fieldErrors?: ApiErrorBody["fieldErrors"]): ApiResult<never> {
  return { ok: false, status: HTTP_STATUS_BY_ERROR_CODE[code], error: { code, message, ...(fieldErrors ? { fieldErrors } : {}) } };
}

function readEnv(env: SchedulerEnv, name: string): string | undefined {
  const value = env[name] ?? env[`NEXT_PUBLIC_${name}`];
  return value && value.trim() ? value.trim() : undefined;
}

/** The caller's Supabase access token: Authorization header first, then the Supabase session cookie. */
export function bearerToken(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  if (authorization?.toLowerCase().startsWith("bearer ")) return authorization.slice(7).trim() || null;
  const cookie = request.headers.get("cookie") ?? "";
  const match = cookie.match(/(?:^|;\s*)(?:sb-[^=]+-auth-token|sb-access-token)=([^;]+)/);
  return match ? decodeURIComponent(match[1]) || null : null;
}

/** Constant-time check of `Authorization: Bearer <secret>`. False when either side is missing. */
export function isCronAuthorized(request: Request, secret: string | undefined): boolean {
  if (!secret) return false;
  const header = request.headers.get("authorization") ?? "";
  if (!header.toLowerCase().startsWith("bearer ")) return false;
  const given = Buffer.from(header.slice(7).trim());
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Maps a PostgREST error to the contract envelope. PT4xx messages come from the database and are safe to show. */
export function mapDatabaseError(status: number, body: unknown): ApiResult<never> {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const code = typeof record.code === "string" ? record.code : "";
  const message = typeof record.message === "string" ? record.message : "";
  if (code === "PT400") return failure("VALIDATION_FAILED", message || "Some fields need attention.");
  if (code === "PT403" || code === "42501") return failure("FORBIDDEN", code === "PT403" && message ? message : "You do not have permission to generate visits.");
  if (code === "PT404") return failure("NOT_FOUND", message || "Maintenance plan not found.");
  if (code === "PT409") return failure("CONFLICT", message || "Visits changed while generating. Try again.");
  if (status === 401 || code.startsWith("PGRST3")) return failure("UNAUTHENTICATED", "Your session has expired. Sign in again.");
  return failure("INTERNAL", "Visit generation failed. Try again, or ask a coordinator to run it manually.");
}

function isRunResult(value: unknown): value is GenerationRunResult {
  if (!value || typeof value !== "object") return false;
  const result = value as Record<string, unknown>;
  return typeof result.runId === "string" && typeof result.businessDate === "string" && Array.isArray(result.conflicts)
    && ["inserted", "skipped", "cancelled", "failed"].every((key) => typeof result[key] === "number");
}

async function callGenerate(apiKey: string, bearer: string, planId: string | null, deps: SchedulerDeps): Promise<ApiResult<GenerationRunResult>> {
  const env = deps.env ?? process.env;
  const base = readEnv(env, "SUPABASE_URL");
  if (!base) return failure("INTERNAL", "Visit generation is not configured on the server.");
  const doFetch = deps.fetch ?? fetch;
  let response: Response;
  try {
    response = await doFetch(`${base.replace(/\/$/, "")}${RPC_PATH}`, {
      method: "POST",
      headers: { apikey: apiKey, Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_plan_id: planId }),
      cache: "no-store",
    });
  } catch {
    return failure("INTERNAL", "The scheduler could not reach the database. Try again.");
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) return mapDatabaseError(response.status, body);
  if (!isRunResult(body)) return failure("INTERNAL", "Visit generation returned an unexpected result.");
  return { ok: true, status: 200, data: body };
}

/** POST /api/maintenance/generate. Body: `{ planId? }`; empty body runs every active plan. */
export async function runManualGeneration(request: Request, deps: SchedulerDeps = {}): Promise<ApiResult<GenerationRunResult>> {
  const token = bearerToken(request);
  if (!token) return failure("UNAUTHENTICATED", "Sign in to generate visits.");

  let input: unknown = {};
  const raw = await request.text().catch(() => "");
  if (raw.trim()) {
    try {
      input = JSON.parse(raw);
    } catch {
      return failure("VALIDATION_FAILED", "The request body is not valid JSON.", { _form: ["The request body is not valid JSON."] });
    }
  }
  const parsed = parseRequest(generateJobsSchema, input);
  if (!parsed.ok) return { ok: false, status: HTTP_STATUS_BY_ERROR_CODE[parsed.error.code], error: parsed.error };

  const anonKey = readEnv(deps.env ?? process.env, "SUPABASE_ANON_KEY");
  if (!anonKey) return failure("INTERNAL", "Visit generation is not configured on the server.");
  return callGenerate(anonKey, token, parsed.data.planId ?? null, deps);
}

/** For GET /api/cron/maintenance (route file owned by PC-S3-08). Runs every active plan for today's business date (Asia/Beirut). */
export async function runCronGeneration(request: Request, deps: SchedulerDeps = {}): Promise<ApiResult<GenerationRunResult>> {
  const env = deps.env ?? process.env;
  const secret = env.CRON_SECRET?.trim();
  if (!secret) return failure("INTERNAL", "The scheduled run is not configured on the server.");
  if (!isCronAuthorized(request, secret)) return failure("UNAUTHENTICATED", "Missing or invalid scheduler credentials.");
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!serviceKey) return failure("INTERNAL", "The scheduled run is not configured on the server.");
  return callGenerate(serviceKey, serviceKey, null, deps);
}

/** JSON response in the contract shape: the data on success, `{ error }` on failure. */
export function toResponse<T>(result: ApiResult<T>): Response {
  return Response.json(result.ok ? result.data : { error: result.error }, {
    status: result.status,
    headers: { "Cache-Control": "no-store" },
  });
}
