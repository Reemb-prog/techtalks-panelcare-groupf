/**
 * Inspections (PC-S2-07): checklist template, private photo evidence and the transactional completion.
 *
 * Photo flow (direct to private storage, so 5 MB photos never pass through the 4.5 MB serverless body limit):
 *   1. POST /api/photos               registerPhoto: validates metadata, inserts the row as the technician
 *                                     (RLS: own open job only; trigger: at most 10 per job).
 *   2. POST /api/inspections/photos/:id/upload
 *                                     createPhotoUpload: one-time signed upload URL for exactly that photo's path,
 *                                     created with the technician's token (storage insert policy: own open job).
 *   3. The browser PUTs the file to that URL. The private bucket enforces 5 MB and JPEG/PNG/WebP.
 *   4. POST /api/jobs/:id/complete    completeJob: checks every photo actually reached storage, validates answers
 *                                     against the template, builds the report snapshot, then calls
 *                                     public.complete_job (one transaction, idempotent on idempotencyKey).
 * A failed upload is recoverable: step 2 can be repeated for the same photo until the object exists.
 */
import type { ChecklistItem, ChecklistTemplate, InspectionPhoto, PhotoMimeType, ReportSnapshot, ServiceReport } from "../../../types";
import { completeJobSchema, parseRequest, registerPhotoSchema, validateAnswersAgainstTemplate } from "../../validations";
import { call, failure, isUuid, mapError, ok, PHOTO_BUCKET, readJson, requireCaller, type Row, type SupabaseDeps } from "./supabase";
import type { ApiResult } from "../../../types";

const EXTENSION: Record<PhotoMimeType, string> = { "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp" };
const UPLOAD_PATH = /^\/?object\/upload\/sign\//;

export function toTemplate(row: Row): ChecklistTemplate {
  return { version: Number(row.version), title: String(row.title), items: (Array.isArray(row.items) ? row.items : []) as ChecklistItem[] };
}

export function toReport(row: Row): ServiceReport {
  return {
    id: String(row.id),
    jobId: String(row.job_id),
    inspectionId: String(row.inspection_id),
    generatedAt: String(row.generated_at),
    snapshot: row.report_snapshot as ReportSnapshot,
  };
}

function toPhoto(row: Row): InspectionPhoto {
  return {
    id: String(row.id),
    jobId: String(row.job_id),
    caption: row.caption == null ? null : String(row.caption),
    mimeType: row.mime_type as PhotoMimeType,
    sizeBytes: Number(row.size_bytes),
    url: null,
    uploadedAt: String(row.uploaded_at),
  };
}

async function latestTemplate(deps: SupabaseDeps, token: string): Promise<ApiResult<ChecklistTemplate>> {
  const result = await call<Row[]>(deps, token, "rest/v1/checklist_templates?select=version,title,items&order=version.desc&limit=1");
  if (!result.ok) return mapError(result);
  const row = result.data?.[0];
  return row ? ok(toTemplate(row)) : failure("INTERNAL", "No checklist is configured yet.");
}

/** GET /api/checklist-template: any signed-in PanelCare user. */
export async function getChecklistTemplate(request: Request, deps: SupabaseDeps = {}): Promise<ApiResult<ChecklistTemplate>> {
  const caller = await requireCaller(request, deps);
  if (!caller.ok) return caller;
  return latestTemplate(deps, caller.data.token);
}

/** POST /api/photos: the job's technician registers photo metadata on an open job. Returns 201 and no storage path. */
export async function registerPhoto(request: Request, deps: SupabaseDeps = {}): Promise<ApiResult<InspectionPhoto>> {
  const caller = await requireCaller(request, deps);
  if (!caller.ok) return caller;
  if (caller.data.role !== "technician") return failure("FORBIDDEN", "Only the assigned technician can add photos.");
  const body = await readJson(request);
  if (!body.ok) return body.error;
  const parsed = parseRequest(registerPhotoSchema, body.value);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  const { jobId, mimeType, sizeBytes, caption } = parsed.data;

  const job = await call<Row[]>(deps, caller.data.token, `rest/v1/maintenance_jobs?id=eq.${jobId}&select=id,status,technician_id`);
  if (!job.ok) return mapError(job);
  const row = job.data?.[0];
  if (!row || row.technician_id !== caller.data.userId) return failure("NOT_FOUND", "Job not found.");
  if (row.status !== "assigned" && row.status !== "in_progress") return failure("CONFLICT", "Photos can only be added to an open job.");

  const id = crypto.randomUUID();
  const inserted = await call<Row[]>(deps, caller.data.token, "rest/v1/inspection_photos?select=id,job_id,caption,mime_type,size_bytes,uploaded_at", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      id,
      job_id: jobId,
      storage_path: `${jobId}/${id}.${EXTENSION[mimeType]}`,
      mime_type: mimeType,
      size_bytes: sizeBytes,
      caption: caption ?? null,
      uploaded_by: caller.data.userId,
    }),
  });
  if (!inserted.ok) {
    if (inserted.code === "PT409") return failure("CONFLICT", "A visit can have at most 10 photos.");
    return mapError(inserted, "Job not found.");
  }
  const photo = inserted.data?.[0];
  return photo ? ok(toPhoto(photo), 201) : failure("INTERNAL", "The photo could not be registered. Try again.");
}

/** POST /api/inspections/photos/:id/upload: signed one-time upload URL for that registered photo. */
export async function createPhotoUpload(request: Request, photoId: string, deps: SupabaseDeps = {}): Promise<ApiResult<{ photoId: string; uploadUrl: string }>> {
  const caller = await requireCaller(request, deps);
  if (!caller.ok) return caller;
  if (caller.data.role !== "technician") return failure("FORBIDDEN", "Only the assigned technician can upload photos.");
  if (!isUuid(photoId)) return failure("NOT_FOUND", "Photo not found.");
  const photo = await call<Row[]>(deps, caller.data.token, `rest/v1/inspection_photos?id=eq.${photoId}&select=id,storage_path,uploaded_by,inspection_id`);
  if (!photo.ok) return mapError(photo);
  const row = photo.data?.[0];
  if (!row || row.uploaded_by !== caller.data.userId) return failure("NOT_FOUND", "Photo not found.");
  if (row.inspection_id) return failure("CONFLICT", "This photo is already part of a submitted inspection.");

  const signed = await call<Row>(deps, caller.data.token, `storage/v1/object/upload/sign/${PHOTO_BUCKET}/${String(row.storage_path)}`, { method: "POST", body: "{}" });
  if (!signed.ok) {
    // Storage answers 400/409 "Duplicate" when the object is already uploaded: nothing left to do.
    if (signed.status === 409 || /duplicate|exists/i.test(signed.message ?? "")) return failure("CONFLICT", "This photo is already uploaded.");
    return mapError(signed, "Photo not found.");
  }
  const relative = String(signed.data?.url ?? "");
  const base = (deps.env ?? process.env).NEXT_PUBLIC_SUPABASE_URL ?? (deps.env ?? process.env).SUPABASE_URL ?? "";
  if (!UPLOAD_PATH.test(relative)) return failure("INTERNAL", "The upload could not be prepared. Try again.");
  return ok({ photoId, uploadUrl: `${base.replace(/\/$/, "")}/storage/v1${relative.startsWith("/") ? "" : "/"}${relative}` });
}

/** Names of the objects present under `<jobId>/` in the private bucket, as seen by the caller. */
async function uploadedObjects(deps: SupabaseDeps, token: string, jobId: string): Promise<Set<string> | ApiResult<never>> {
  const listed = await call<Row[]>(deps, token, `storage/v1/object/list/${PHOTO_BUCKET}`, {
    method: "POST",
    body: JSON.stringify({ prefix: `${jobId}/`, limit: 100, offset: 0 }),
  });
  if (!listed.ok) return mapError(listed);
  return new Set((listed.data ?? []).map((item) => `${jobId}/${String(item.name)}`));
}

/** POST /api/jobs/:id/complete: the assigned technician completes an in-progress visit. */
export async function completeJob(request: Request, jobId: string, deps: SupabaseDeps = {}): Promise<ApiResult<ServiceReport>> {
  const caller = await requireCaller(request, deps);
  if (!caller.ok) return caller;
  if (caller.data.role !== "technician") return failure("FORBIDDEN", "Only the assigned technician can complete a visit.");
  if (!isUuid(jobId)) return failure("NOT_FOUND", "Job not found.");
  const body = await readJson(request);
  if (!body.ok) return body.error;
  const parsed = parseRequest(completeJobSchema, body.value);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  const input = parsed.data;
  const token = caller.data.token;

  const jobResult = await call<Row[]>(
    deps,
    token,
    `rest/v1/maintenance_jobs?id=eq.${jobId}&select=id,status,scheduled_date,technician_id,system_id,solar_systems(id,label,capacity_kw,sites(id,label,address_line1,city,country,customers(id,display_name)))`,
  );
  if (!jobResult.ok) return mapError(jobResult, "Job not found.");
  const job = jobResult.data?.[0];
  if (!job || job.technician_id !== caller.data.userId) return failure("NOT_FOUND", "Job not found.");

  // Already completed: let the database decide (same key → same report, other key → 409).
  if (job.status !== "completed") {
    const template = await latestTemplate(deps, token);
    if (!template.ok) return template;
    if (input.checklistVersion !== template.data.version) return failure("CONFLICT", "The checklist was updated. Reload the job and try again.");
    const answerErrors = validateAnswersAgainstTemplate(template.data, input.answers);
    if (Object.keys(answerErrors).length) return failure("VALIDATION_FAILED", "Some checklist items need attention.", answerErrors);

    let photos: Row[] = [];
    if (input.photoIds.length) {
      const photoResult = await call<Row[]>(deps, token, `rest/v1/inspection_photos?id=in.(${input.photoIds.join(",")})&job_id=eq.${jobId}&select=id,caption,storage_path`);
      if (!photoResult.ok) return mapError(photoResult);
      photos = photoResult.data ?? [];
      if (photos.length !== new Set(input.photoIds).size) {
        return failure("VALIDATION_FAILED", "Some photos could not be found.", { photoIds: ["Remove the missing photos and try again."] });
      }
      const present = await uploadedObjects(deps, token, jobId);
      if (!(present instanceof Set)) return present;
      const missing = photos.filter((photo) => !present.has(String(photo.storage_path)));
      if (missing.length) {
        return failure("VALIDATION_FAILED", "Some photos did not finish uploading.", {
          photoIds: missing.map((photo) => `Photo ${String(photo.id)} did not finish uploading. Retry the upload.`),
        });
      }
    }

    const componentsResult = await call<Row[]>(deps, token, `rest/v1/components?system_id=eq.${String(job.system_id)}&status=eq.active&select=id,type,manufacturer,model,serial_number`);
    if (!componentsResult.ok) return mapError(componentsResult);

    const system = (job.solar_systems ?? {}) as Row;
    const site = (system.sites ?? {}) as Row;
    const customer = (site.customers ?? {}) as Row;
    if (!system.id || !site.id || !customer.id) return failure("INTERNAL", "Job data is incomplete.");
    const at = (deps.now ?? (() => new Date()))().toISOString();
    const confirmation = { typedName: input.confirmation.typedName, acknowledged: true as const, confirmedAt: at };
    const byId = new Map(photos.map((photo) => [String(photo.id), photo]));
    const snapshot: ReportSnapshot = {
      customer: { id: String(customer.id), displayName: String(customer.display_name) },
      site: { id: String(site.id), label: String(site.label), address: `${String(site.address_line1)}, ${String(site.city)}, ${String(site.country)}` },
      system: { id: String(system.id), label: String(system.label), capacityKw: Number(system.capacity_kw) },
      components: (componentsResult.data ?? []).map((row) => ({
        id: String(row.id),
        type: row.type as ReportSnapshot["components"][number]["type"],
        manufacturer: String(row.manufacturer),
        model: String(row.model),
        serialNumber: String(row.serial_number),
      })),
      job: { id: jobId, scheduledDate: String(job.scheduled_date), completedAt: at, technicianId: caller.data.userId, technicianName: caller.data.displayName },
      checklist: {
        version: template.data.version,
        title: template.data.title,
        lines: template.data.items.map((item) => ({ itemId: item.id, label: item.label, kind: item.kind, unit: item.unit ?? null, value: input.answers[item.id] ?? null })),
      },
      notes: input.notes?.trim() ? input.notes.trim() : null,
      photos: input.photoIds.map((id) => ({ id, caption: byId.get(id)?.caption == null ? null : String(byId.get(id)?.caption) })),
      confirmation,
    };
    return runCompletion(deps, token, jobId, input, snapshot, 201);
  }
  return runCompletion(deps, token, jobId, input, {}, 200);
}

async function runCompletion(
  deps: SupabaseDeps,
  token: string,
  jobId: string,
  input: { checklistVersion: number; answers: object; notes?: string; photoIds: string[]; confirmation: { typedName: string }; idempotencyKey: string },
  snapshot: object,
  successStatus: number,
): Promise<ApiResult<ServiceReport>> {
  const result = await call<Row>(deps, token, "rest/v1/rpc/complete_job", {
    method: "POST",
    body: JSON.stringify({
      p_job_id: jobId,
      p_checklist_version: input.checklistVersion,
      p_answers: input.answers,
      p_notes: input.notes ?? null,
      p_photo_ids: input.photoIds,
      p_typed_name: input.confirmation.typedName,
      p_idempotency_key: input.idempotencyKey,
      p_report_snapshot: snapshot,
    }),
  });
  if (!result.ok) {
    if (result.code === "PT409") {
      return failure("CONFLICT", /checklist/i.test(result.message ?? "") ? "The checklist was updated. Reload the job and try again." : "This visit can no longer be completed. Reload it to see its status.");
    }
    if (result.code === "PT400") return failure("VALIDATION_FAILED", "Some photos could not be found.", { photoIds: ["Remove the missing photos and try again."] });
    return mapError(result, "Job not found.");
  }
  const row = Array.isArray(result.data) ? (result.data[0] as Row) : result.data;
  if (!row?.id) return failure("INTERNAL", "The report could not be read back. Check the job before trying again.");
  // A replay of an already completed visit returns the original report with 200.
  return ok(toReport(row), successStatus);
}
