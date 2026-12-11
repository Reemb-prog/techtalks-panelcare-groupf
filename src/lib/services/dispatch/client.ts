/**
 * Browser adapters for dispatch (PC-S2-06) and maintenance plans/generation (PC-S2-04/05 routes). The session is in
 * httpOnly cookies (PC-S2-02), so nothing here handles tokens. Kept outside src/lib/adapters/, which is network-free.
 */
import type {
  ApiErrorBody,
  ApiResult,
  CreatePlanRequest,
  DispatchAdapter,
  GenerateJobsRequest,
  GenerationRunResult,
  JobListItem,
  JobListQuery,
  JobPatchRequest,
  MaintenanceAdapter,
  MaintenancePlan,
  Paginated,
  PlanListItem,
  PlanListQuery,
  TechnicianSummary,
  UpdatePlanRequest,
} from "../../../types";

type FetchLike = typeof fetch;
const defaultFetch: FetchLike = (input, init) => fetch(input, init);

export async function apiRequest<T>(fetchImpl: FetchLike, path: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const response = await fetchImpl(path, {
      credentials: "same-origin",
      cache: "no-store",
      ...init,
      headers: { "Content-Type": "application/json", ...(init?.headers as Record<string, string> | undefined) },
    });
    const body = (await response.json().catch(() => null)) as unknown;
    if (response.ok) return { ok: true, status: response.status, data: body as T };
    const error = (body as { error?: ApiErrorBody } | null)?.error;
    return { ok: false, status: response.status, error: error ?? { code: response.status === 401 ? "UNAUTHENTICATED" : "INTERNAL", message: "Something went wrong. Try again." } };
  } catch {
    return { ok: false, status: 0, error: { code: "INTERNAL", message: "You appear to be offline. Check the connection and try again." } };
  }
}

/** `status` arrays become repeated params; empty values are dropped. */
export function toSearch(values: object): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) value.forEach((item) => params.append(key, String(item)));
    else params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

export function createApiDispatchAdapter(fetchImpl: FetchLike = defaultFetch): DispatchAdapter {
  return {
    source: "api",
    listJobs: (query: JobListQuery = {}) => apiRequest<Paginated<JobListItem>>(fetchImpl, `/api/jobs${toSearch(query)}`),
    getJob: (id) => apiRequest<JobListItem>(fetchImpl, `/api/jobs/${encodeURIComponent(id)}`),
    updateJob: (id, request: JobPatchRequest) => apiRequest<JobListItem>(fetchImpl, `/api/jobs/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(request) }),
    listTechnicians: () => apiRequest<TechnicianSummary[]>(fetchImpl, "/api/technicians"),
  };
}

export function createApiMaintenanceAdapter(fetchImpl: FetchLike = defaultFetch): MaintenanceAdapter {
  return {
    source: "api",
    listPlans: (query: PlanListQuery = {}) => apiRequest<Paginated<PlanListItem>>(fetchImpl, `/api/maintenance-plans${toSearch(query)}`),
    getPlan: (id) => apiRequest<MaintenancePlan>(fetchImpl, `/api/maintenance-plans/${encodeURIComponent(id)}`),
    createPlan: (request: CreatePlanRequest) => apiRequest<MaintenancePlan>(fetchImpl, "/api/maintenance-plans", { method: "POST", body: JSON.stringify(request) }),
    updatePlan: (id, request: UpdatePlanRequest) => apiRequest<MaintenancePlan>(fetchImpl, `/api/maintenance-plans/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(request) }),
    generateJobs: (request: GenerateJobsRequest = {}) => apiRequest<GenerationRunResult>(fetchImpl, "/api/maintenance/generate", { method: "POST", body: JSON.stringify(request) }),
  };
}
