/**
 * REAL auth adapter (PC-S2-02): talks to the PanelCare /api/auth/* routes. The session lives in httpOnly cookies
 * set by the server, so this code never sees a token, and it never sends a role.
 */
import type { ApiErrorBody, ApiResult, AuthAdapter, Profile, Session, SignInRequest } from "../../types";

async function call<T>(fetchImpl: typeof fetch, path: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const response = await fetchImpl(path, { credentials: "same-origin", cache: "no-store", ...init });
    const body = (await response.json().catch(() => null)) as unknown;
    if (response.ok) return { ok: true, status: response.status, data: body as T };
    const error = (body as { error?: ApiErrorBody } | null)?.error;
    return {
      ok: false,
      status: response.status,
      error: error ?? { code: response.status === 401 ? "UNAUTHENTICATED" : "INTERNAL", message: "Something went wrong. Try again." },
    };
  } catch {
    return { ok: false, status: 0, error: { code: "INTERNAL", message: "You appear to be offline. Check the connection and try again." } };
  }
}

export function createApiAuthAdapter(fetchImpl: typeof fetch = (input, init) => fetch(input, init)): AuthAdapter {
  return {
    source: "api",
    getSession: () => call<Session | null>(fetchImpl, "/api/auth/session"),
    signIn: (request: SignInRequest) =>
      call<Session>(fetchImpl, "/api/auth/sign-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: request.email, password: request.password }),
      }),
    signOut: () => call<null>(fetchImpl, "/api/auth/sign-out", { method: "POST" }),
    getProfile: () => call<Profile>(fetchImpl, "/api/auth/profile"),
  };
}
