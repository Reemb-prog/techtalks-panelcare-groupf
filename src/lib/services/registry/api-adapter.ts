import type { ApiErrorBody, ApiResult, Adapters, Component, CreateComponentRequest, CreateCustomerRequest, CreateSiteRequest, CreateSystemRequest, Customer, CustomerDetail, CustomerListItem, CustomerListQuery, Paginated, Site, SystemDetail, SystemListItem, SystemListQuery, Uuid } from "../../../types";

/** Browser adapter for the server routes. Auth is carried by the existing Supabase cookie/session. */
export function createApiRegistryAdapter(): Adapters["registry"] {
  async function request<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
    try {
      const response = await fetch(path, { ...init, credentials: "include", headers: { "content-type": "application/json", ...(init?.headers ?? {}) }, cache: "no-store" });
      const body = await response.json().catch(() => null) as T | { error?: ApiErrorBody } | null;
      if (!response.ok) {
        const error = body && typeof body === "object" && "error" in body && body.error ? body.error : { code: "INTERNAL" as const, message: "The registry request failed." };
        return { ok: false, status: response.status, error };
      }
      return { ok: true, status: response.status, data: body as T };
    } catch {
      return { ok: false, status: 500, error: { code: "INTERNAL", message: "The registry request could not be reached." } };
    }
  }
  const query = (values: Record<string, unknown>) => {
    const params = new URLSearchParams();
    Object.entries(values).forEach(([key, value]) => { if (value !== undefined && value !== "") params.set(key, String(value)); });
    const suffix = params.toString(); return suffix ? `?${suffix}` : "";
  };
  return {
    source: "api",
    listCustomers: (values: CustomerListQuery = {}) => request<Paginated<CustomerListItem>>(`/api/customers${query(values as Record<string, unknown>)}`),
    getCustomer: (id: Uuid) => request<CustomerDetail>(`/api/customers/${encodeURIComponent(id)}`),
    createCustomer: (input: CreateCustomerRequest) => request<Customer>("/api/customers", { method: "POST", body: JSON.stringify(input) }),
    createSite: (input: CreateSiteRequest) => request<Site>("/api/sites", { method: "POST", body: JSON.stringify(input) }),
    listSystems: (values: SystemListQuery = {}) => request<Paginated<SystemListItem>>(`/api/systems${query(values as Record<string, unknown>)}`),
    getSystem: (id: Uuid) => request<SystemDetail>(`/api/systems/${encodeURIComponent(id)}`),
    createSystem: (input: CreateSystemRequest) => request<SystemDetail>("/api/systems", { method: "POST", body: JSON.stringify(input) }),
    createComponent: (input: CreateComponentRequest) => request<Component>("/api/components", { method: "POST", body: JSON.stringify(input) }),
  };
}
