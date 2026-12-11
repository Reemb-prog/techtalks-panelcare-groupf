import { completeJobSchema, registerPhotoSchema } from "../../lib/validations/inspections";
import { parseRequest } from "../../lib/validations/errors";
import { MAX_PHOTOS_PER_JOB } from "../../types";
import type {
  ApiErrorBody, ApiResult, ChecklistTemplate, CompleteJobRequest, FieldErrors, InspectionsAdapter,
  RegisterPhotoRequest, ServiceReport,
} from "../../types";
import { validateChecklist, type InspectionDraft } from "./inspection-form";

export type PreparedInspection = {
  completion: Omit<CompleteJobRequest, "photoIds">;
  photos: { selectionId: string; metadata: RegisterPhotoRequest; file: Blob }[];
};

export function prepareInspection(jobId: string, template: ChecklistTemplate, draft: InspectionDraft, idempotencyKey: string) {
  const { answers, fieldErrors } = validateChecklist(template, draft.answers);
  if (draft.checklistVersion !== template.version) {
    fieldErrors.checklistVersion = ["The checklist was updated. Return to the checklist and review your answers."];
  }
  if (draft.photos.length > MAX_PHOTOS_PER_JOB) {
    fieldErrors.photoIds = [`Choose no more than ${MAX_PHOTOS_PER_JOB} photos per job.`];
  }

  const photos: PreparedInspection["photos"] = [];
  for (const { id, file, caption } of draft.photos) {
    const parsed = parseRequest(registerPhotoSchema, { jobId, fileName: file.name, mimeType: file.type, sizeBytes: file.size, caption });
    if (!parsed.ok) {
      (fieldErrors.photoIds ??= []).push(`${file.name}: ${Object.values(parsed.error.fieldErrors ?? {}).flat()[0] ?? parsed.error.message}`);
    } else {
      photos.push({ selectionId: id, metadata: parsed.data, file });
    }
  }

  const payload = parseRequest(completeJobSchema, {
    checklistVersion: template.version,
    answers,
    notes: draft.notes,
    photoIds: [],
    confirmation: { typedName: draft.customerName, acknowledged: draft.acknowledged },
    idempotencyKey,
  });
  if (!payload.ok) {
    return { ok: false as const, errors: { ...payload.error.fieldErrors, ...fieldErrors } };
  }
  if (Object.keys(fieldErrors).length) return { ok: false as const, errors: fieldErrors };

  const { checklistVersion, notes, confirmation } = payload.data;
  return {
    ok: true as const,
    prepared: { completion: { checklistVersion, answers, notes, confirmation, idempotencyKey }, photos },
  };
}

export type SubmissionAttempt = {
  prepared: PreparedInspection;
  request?: CompleteJobRequest;
};

type Progress = { phase: "photo"; selectionId: string } | { phase: "completion" };
export type SubmissionResult = { phase: "completion"; result: ApiResult<ServiceReport> }
  | { phase: "photo"; selectionId: string; result: Extract<ApiResult<never>, { ok: false }> }
  | { phase: "unknown-photo"; selectionId: string }
  | { phase: "unknown-completion" };

export async function submitMockInspection(
  jobId: string,
  inspections: Pick<InspectionsAdapter, "registerPhoto" | "completeJob">,
  attempt: SubmissionAttempt,
  registered: Map<string, string>,
  onProgress: (progress: Progress) => void,
  /** Real backend (PC-S2-07): registers AND uploads the file. Mock mode registers metadata only. */
  upload?: (metadata: RegisterPhotoRequest, file: Blob) => Promise<ApiResult<{ id: string }>>,
): Promise<SubmissionResult> {
  if (!attempt.request) {
    const photoIds: string[] = [];
    for (const { selectionId, metadata, file } of attempt.prepared.photos) {
      const priorId = registered.get(selectionId);
      if (priorId) {
        photoIds.push(priorId);
        continue;
      }
      onProgress({ phase: "photo", selectionId });
      try {
        const result = upload ? await upload(metadata, file) : await inspections.registerPhoto(metadata);
        if (!result.ok) return { phase: "photo", selectionId, result };
        registered.set(selectionId, result.data.id);
        photoIds.push(result.data.id);
      } catch {
        return { phase: "unknown-photo", selectionId };
      }
    }
    // Keep the original payload, including its submission ID, for every replay.
    attempt.request = { ...attempt.prepared.completion, photoIds };
  }

  onProgress({ phase: "completion" });
  try {
    return { phase: "completion", result: await inspections.completeJob(jobId, attempt.request) };
  } catch {
    return { phase: "unknown-completion" };
  }
}

export type FailureAction = "check" | "retry" | "edit" | "reload" | "none";

/** What the technician can do after the adapter rejects a photo or the completion. */
export function describeFailure(phase: "photo" | "completion", error: ApiErrorBody): { message: string; action: FailureAction } {
  if (error.code === "UNAUTHENTICATED" || error.code === "FORBIDDEN" || error.code === "NOT_FOUND") {
    return {
      message: phase === "photo" ? "You don't have permission to add photos to this job." : "You don't have permission to complete this job.",
      action: "none",
    };
  }
  // CONFLICT means the job or checklist changed elsewhere: only a fresh copy of the job can resolve it.
  return { message: error.message, action: error.code === "CONFLICT" ? "reload" : error.code === "INTERNAL" ? "retry" : "edit" };
}

export function groupReviewErrors(errors: FieldErrors) {
  const name = errors["confirmation.typedName"]?.[0];
  const acknowledged = errors["confirmation.acknowledged"]?.[0];
  const checklist = Object.keys(errors).some((field) => field === "checklistVersion" || field.startsWith("answers."));
  const evidence = [...(errors.photoIds ?? []), ...(errors.notes ?? [])];
  return { name, acknowledged, checklist, evidence };
}
