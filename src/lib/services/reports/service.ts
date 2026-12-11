/**
 * Service reports (PC-S2-07). Reports and their photos are private evidence: RLS lets coordinators read every report
 * and a technician only reports for jobs assigned to them; everything else is 404 (never 403, so ids are not probed).
 */
import type { ApiResult, ServiceReport } from "../../../types";
import { toReport } from "../inspections/service";
import { call, failure, isUuid, mapError, ok, PHOTO_BUCKET, requireCaller, type Row, type SupabaseDeps } from "../inspections/supabase";

const SIGNED_URL_SECONDS = 60;

/** GET /api/reports/:id */
export async function getReport(request: Request, id: string, deps: SupabaseDeps = {}): Promise<ApiResult<ServiceReport>> {
  const caller = await requireCaller(request, deps);
  if (!caller.ok) return caller;
  if (!isUuid(id)) return failure("NOT_FOUND", "Report not found.");
  const result = await call<Row[]>(deps, caller.data.token, `rest/v1/service_reports?id=eq.${id}&select=id,job_id,inspection_id,generated_at,report_snapshot`);
  if (!result.ok) return mapError(result, "Report not found.");
  const row = result.data?.[0];
  return row ? ok(toReport(row)) : failure("NOT_FOUND", "Report not found.");
}

/** GET /api/reports/:id/photos/:photoId → short-lived signed URL for a photo that belongs to that report. */
export async function getReportPhotoUrl(request: Request, reportId: string, photoId: string, deps: SupabaseDeps = {}): Promise<ApiResult<{ url: string }>> {
  const report = await getReport(request, reportId, deps);
  if (!report.ok) return report;
  if (!isUuid(photoId) || !report.data.snapshot.photos?.some((photo) => photo.id === photoId)) return failure("NOT_FOUND", "Photo not found.");
  const caller = await requireCaller(request, deps);
  if (!caller.ok) return caller;
  const photo = await call<Row[]>(deps, caller.data.token, `rest/v1/inspection_photos?id=eq.${photoId}&job_id=eq.${report.data.jobId}&select=storage_path`);
  if (!photo.ok) return mapError(photo, "Photo not found.");
  const path = photo.data?.[0]?.storage_path;
  if (typeof path !== "string") return failure("NOT_FOUND", "Photo not found.");
  const signed = await call<Row>(deps, caller.data.token, `storage/v1/object/sign/${PHOTO_BUCKET}/${path}`, {
    method: "POST",
    body: JSON.stringify({ expiresIn: SIGNED_URL_SECONDS }),
  });
  if (!signed.ok) return mapError(signed, "Photo not found.");
  const relative = String(signed.data?.signedURL ?? signed.data?.signedUrl ?? "");
  if (!relative.includes("/object/sign/")) return failure("INTERNAL", "The photo could not be opened. Try again.");
  const env = deps.env ?? process.env;
  const base = String(env.NEXT_PUBLIC_SUPABASE_URL ?? env.SUPABASE_URL ?? "").replace(/\/$/, "");
  return ok({ url: `${base}/storage/v1${relative.startsWith("/") ? "" : "/"}${relative}` });
}

/** Redirects to the signed URL; errors use the JSON envelope. Never cached. */
export function photoRedirect(result: ApiResult<{ url: string }>): Response {
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status, headers: { "Cache-Control": "no-store" } });
  return new Response(null, { status: 302, headers: { Location: result.data.url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
