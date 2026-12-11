/**
 * Browser side of PC-S2-07: the real InspectionsAdapter and the photo uploader. The session lives in httpOnly
 * cookies (PC-S2-02), so nothing here sees a token. Lives outside src/lib/adapters/, which must stay network-free.
 */
import type { ApiErrorBody, ApiResult, ChecklistTemplate, InspectionPhoto, InspectionsAdapter, RegisterPhotoRequest, ServiceReport } from "../../../types";

type FetchLike = typeof fetch;
const defaultFetch: FetchLike = (input, init) => fetch(input, init);

async function request<T>(fetchImpl: FetchLike, path: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const response = await fetchImpl(path, { credentials: "same-origin", cache: "no-store", ...init });
    const body = (await response.json().catch(() => null)) as unknown;
    if (response.ok) return { ok: true, status: response.status, data: body as T };
    const error = (body as { error?: ApiErrorBody } | null)?.error;
    return { ok: false, status: response.status, error: error ?? { code: "INTERNAL", message: "Something went wrong. Try again." } };
  } catch {
    return { ok: false, status: 0, error: { code: "INTERNAL", message: "You appear to be offline. Check the connection and try again." } };
  }
}

const postJson = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export function createApiInspectionsAdapter(fetchImpl: FetchLike = defaultFetch): InspectionsAdapter {
  return {
    source: "api",
    getChecklistTemplate: () => request<ChecklistTemplate>(fetchImpl, "/api/checklist-template"),
    registerPhoto: (metadata: RegisterPhotoRequest) => request<InspectionPhoto>(fetchImpl, "/api/photos", postJson(metadata)),
    completeJob: (jobId, body) => request<ServiceReport>(fetchImpl, `/api/jobs/${encodeURIComponent(jobId)}/complete`, postJson(body)),
    getReport: (id) => request<ServiceReport>(fetchImpl, `/api/reports/${encodeURIComponent(id)}`),
  };
}

/** Registers a photo, then uploads its bytes straight to private storage through a one-time signed URL. */
export type PhotoUploader = (metadata: RegisterPhotoRequest, file: Blob) => Promise<ApiResult<InspectionPhoto>>;

/**
 * Resumable: a file that was registered but whose upload failed keeps its photo id, so a retry only repeats the
 * upload and never registers a second photo for the same file.
 */
export function createPhotoUploader(fetchImpl: FetchLike = defaultFetch): PhotoUploader {
  const registered = new WeakMap<Blob, InspectionPhoto>();
  return async (metadata, file) => {
    let photo = registered.get(file);
    if (!photo) {
      const result = await request<InspectionPhoto>(fetchImpl, "/api/photos", postJson(metadata));
      if (!result.ok) return result;
      photo = result.data;
      registered.set(file, photo);
    }
    const target = await request<{ uploadUrl: string }>(fetchImpl, `/api/inspections/photos/${photo.id}/upload`, { method: "POST" });
    if (!target.ok) {
      // Already uploaded on an earlier attempt whose response was lost.
      if (target.error.code === "CONFLICT" && /already uploaded/i.test(target.error.message)) return { ok: true, status: 201, data: photo };
      return target;
    }
    try {
      const upload = await fetchImpl(target.data.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": metadata.mimeType, "x-upsert": "false" },
        body: file,
      });
      if (!upload.ok) {
        return { ok: false, status: upload.status, error: { code: upload.status === 413 ? "VALIDATION_FAILED" : "INTERNAL", message: upload.status === 413 ? "This photo is too large." : "The photo upload failed. Retry to continue." } };
      }
    } catch {
      return { ok: false, status: 0, error: { code: "INTERNAL", message: "The photo upload was interrupted. Retry to continue." } };
    }
    return { ok: true, status: 201, data: photo };
  };
}

/** Same-origin URL that redirects to a short-lived signed URL; access is checked on every request. */
export const reportPhotoUrl = (reportId: string, photoId: string) => `/api/reports/${encodeURIComponent(reportId)}/photos/${encodeURIComponent(photoId)}`;
