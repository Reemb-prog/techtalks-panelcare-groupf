/**
 * Server-only session handling for PanelCare (PC-S2-02), built on Supabase Auth's REST API.
 *
 * - Sign-in exchanges email + password for Supabase tokens and stores them in httpOnly, SameSite=Lax cookies
 *   (`sb-access-token`, `sb-refresh-token`). JavaScript in the browser can never read them.
 * - The role ALWAYS comes from `public.profiles` read with the caller's own token (RLS: a user reads their own row).
 *   The client never sends a role, and a decoded token is never trusted on its own: Supabase verifies it on every call.
 * - Only the public anon key is used here. The service-role key is never read by this module.
 *
 * Other route handlers read the same `sb-access-token` cookie (registry PC-S2-03, scheduler PC-S2-05) and let the
 * database decide what the caller may do; `getCaller` is available for handlers that need the profile first.
 */
import { z } from "zod";
import type { ApiErrorBody, ApiResult, Profile, Role, Session } from "../../types";
import { HTTP_STATUS_BY_ERROR_CODE, ROLES } from "../../types";

export const ACCESS_COOKIE = "sb-access-token";
export const REFRESH_COOKIE = "sb-refresh-token";
const REFRESH_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;
/** Refresh a little before the access token expires, so a request in flight does not fail. */
const EXPIRY_MARGIN_SECONDS = 30;

export type AuthEnv = Record<string, string | undefined>;

export interface AuthDeps {
  fetch?: typeof fetch;
  env?: AuthEnv;
  now?: () => Date;
}

export interface CookieChange {
  name: string;
  value: string;
  /** Seconds; 0 deletes the cookie. */
  maxAge: number;
}

export interface AuthOutcome<T> {
  result: ApiResult<T>;
  cookies: CookieChange[];
}

export interface Caller {
  profile: Profile;
  accessToken: string;
  expiresAt: Date;
}

export const signInSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email({ error: "Enter a valid email address." }).max(254)),
  password: z.string().min(1, { error: "Enter your password." }).max(200),
});

const GENERIC_SIGN_IN_ERROR = "Email or password is incorrect.";
const NO_ACCESS_ERROR = "This account does not have PanelCare access. Ask a coordinator.";
const NOT_CONFIGURED = "Sign-in is not configured on the server.";

function failure(code: ApiErrorBody["code"], message: string, fieldErrors?: ApiErrorBody["fieldErrors"]): ApiResult<never> {
  return { ok: false, status: HTTP_STATUS_BY_ERROR_CODE[code], error: { code, message, ...(fieldErrors ? { fieldErrors } : {}) } };
}

function config(env: AuthEnv): { url: string; anonKey: string } | null {
  const url = (env.NEXT_PUBLIC_SUPABASE_URL ?? env.SUPABASE_URL)?.trim();
  const anonKey = (env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? env.SUPABASE_ANON_KEY)?.trim();
  return url && anonKey ? { url: url.replace(/\/$/, ""), anonKey } : null;
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim()) || null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Reads `sub` and `exp` only to decide whether to refresh; Supabase still verifies the token on every use. */
function tokenClaims(token: string): { sub: string; exp: number } | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
    return typeof payload.sub === "string" && typeof payload.exp === "number" ? { sub: payload.sub, exp: payload.exp } : null;
  } catch {
    return null;
  }
}

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: { id: string };
}

async function tokenRequest(
  cfg: { url: string; anonKey: string },
  grant: "password" | "refresh_token",
  body: Record<string, string>,
  deps: AuthDeps,
): Promise<{ ok: true; data: TokenResponse } | { ok: false; status: number }> {
  try {
    const response = await (deps.fetch ?? fetch)(`${cfg.url}/auth/v1/token?grant_type=${grant}`, {
      method: "POST",
      headers: { apikey: cfg.anonKey, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    if (!response.ok) return { ok: false, status: response.status };
    const data = (await response.json()) as Partial<TokenResponse>;
    if (!data.access_token || !data.refresh_token || typeof data.expires_in !== "number" || !data.user?.id) return { ok: false, status: 502 };
    return { ok: true, data: data as TokenResponse };
  } catch {
    return { ok: false, status: 503 };
  }
}

type ProfileLookup = { kind: "found"; profile: Profile } | { kind: "none" } | { kind: "unauthorized" } | { kind: "error" };

async function loadProfile(cfg: { url: string; anonKey: string }, accessToken: string, userId: string, deps: AuthDeps): Promise<ProfileLookup> {
  try {
    const response = await (deps.fetch ?? fetch)(
      `${cfg.url}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=id,display_name,email,role,active`,
      { headers: { apikey: cfg.anonKey, Authorization: `Bearer ${accessToken}` }, cache: "no-store" },
    );
    if (response.status === 401) return { kind: "unauthorized" };
    if (!response.ok) return { kind: "error" };
    const rows = (await response.json()) as Array<Record<string, unknown>>;
    const row = Array.isArray(rows) ? rows[0] : undefined;
    if (!row || !(ROLES as readonly string[]).includes(String(row.role))) return { kind: "none" };
    return {
      kind: "found",
      profile: {
        id: String(row.id),
        displayName: String(row.display_name),
        email: String(row.email),
        role: row.role as Role,
        active: row.active === true,
      },
    };
  } catch {
    return { kind: "error" };
  }
}

function sessionCookies(tokens: TokenResponse): CookieChange[] {
  return [
    { name: ACCESS_COOKIE, value: tokens.access_token, maxAge: tokens.expires_in },
    { name: REFRESH_COOKIE, value: tokens.refresh_token, maxAge: REFRESH_MAX_AGE_SECONDS },
  ];
}

const CLEAR_COOKIES: CookieChange[] = [
  { name: ACCESS_COOKIE, value: "", maxAge: 0 },
  { name: REFRESH_COOKIE, value: "", maxAge: 0 },
];

export function toSession(profile: Profile, expiresAt: Date): Session {
  return { userId: profile.id, displayName: profile.displayName, role: profile.role, expiresAt: expiresAt.toISOString() };
}

async function revoke(cfg: { url: string; anonKey: string }, accessToken: string, deps: AuthDeps): Promise<void> {
  try {
    await (deps.fetch ?? fetch)(`${cfg.url}/auth/v1/logout`, {
      method: "POST",
      headers: { apikey: cfg.anonKey, Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    });
  } catch {
    // Best effort: the cookies are cleared either way.
  }
}

/**
 * The signed-in caller, refreshing the session when the access token is missing or about to expire.
 * Returns null (and cookies to clear) when there is no valid session or the profile is missing/inactive.
 */
export async function getCaller(request: Request, deps: AuthDeps = {}): Promise<{ caller: Caller | null; cookies: CookieChange[]; error?: ApiResult<never> }> {
  const cfg = config(deps.env ?? process.env);
  if (!cfg) return { caller: null, cookies: [], error: failure("INTERNAL", NOT_CONFIGURED) };
  const nowSeconds = Math.floor((deps.now ?? (() => new Date()))().getTime() / 1000);

  const access = readCookie(request, ACCESS_COOKIE);
  const claims = access ? tokenClaims(access) : null;
  if (access && claims && claims.exp - nowSeconds > EXPIRY_MARGIN_SECONDS) {
    const lookup = await loadProfile(cfg, access, claims.sub, deps);
    if (lookup.kind === "found") {
      if (!lookup.profile.active) return { caller: null, cookies: CLEAR_COOKIES };
      return { caller: { profile: lookup.profile, accessToken: access, expiresAt: new Date(claims.exp * 1000) }, cookies: [] };
    }
    if (lookup.kind === "none") return { caller: null, cookies: CLEAR_COOKIES };
    if (lookup.kind === "error") return { caller: null, cookies: [], error: failure("INTERNAL", "Your session could not be checked. Try again.") };
    // "unauthorized": revoked or invalid token; fall through to the refresh token.
  }

  const refresh = readCookie(request, REFRESH_COOKIE);
  if (!refresh) return { caller: null, cookies: access ? CLEAR_COOKIES : [] };
  const refreshed = await tokenRequest(cfg, "refresh_token", { refresh_token: refresh }, deps);
  if (!refreshed.ok) {
    if (refreshed.status >= 500) return { caller: null, cookies: [], error: failure("INTERNAL", "Your session could not be checked. Try again.") };
    return { caller: null, cookies: CLEAR_COOKIES };
  }
  const lookup = await loadProfile(cfg, refreshed.data.access_token, refreshed.data.user.id, deps);
  if (lookup.kind !== "found" || !lookup.profile.active) {
    if (lookup.kind === "error") return { caller: null, cookies: [], error: failure("INTERNAL", "Your session could not be checked. Try again.") };
    return { caller: null, cookies: CLEAR_COOKIES };
  }
  return {
    caller: {
      profile: lookup.profile,
      accessToken: refreshed.data.access_token,
      expiresAt: new Date((nowSeconds + refreshed.data.expires_in) * 1000),
    },
    cookies: sessionCookies(refreshed.data),
  };
}

/** POST /api/auth/sign-in with JSON `{ email, password }`. One generic message for every credential failure. */
export async function signIn(request: Request, deps: AuthDeps = {}): Promise<AuthOutcome<Session>> {
  // JSON only: an HTML form on another site cannot send this content type without a CORS preflight.
  if (!(request.headers.get("content-type") ?? "").toLowerCase().includes("application/json")) {
    return { result: failure("VALIDATION_FAILED", "Send the sign-in details as JSON."), cookies: [] };
  }
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return { result: failure("VALIDATION_FAILED", "Some fields need attention.", { _form: ["The request body is not valid JSON."] }), cookies: [] };
  }
  const parsed = signInSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path.join(".") || "_form";
      (fieldErrors[key] ??= []).push(issue.message);
    }
    return { result: failure("VALIDATION_FAILED", "Some fields need attention.", fieldErrors), cookies: [] };
  }

  const cfg = config(deps.env ?? process.env);
  if (!cfg) return { result: failure("INTERNAL", NOT_CONFIGURED), cookies: [] };
  const now = (deps.now ?? (() => new Date()))();

  const tokens = await tokenRequest(cfg, "password", { email: parsed.data.email, password: parsed.data.password }, deps);
  if (!tokens.ok) {
    if (tokens.status === 400 || tokens.status === 401 || tokens.status === 422) return { result: failure("UNAUTHENTICATED", GENERIC_SIGN_IN_ERROR), cookies: [] };
    if (tokens.status === 429) return { result: failure("UNAUTHENTICATED", "Too many attempts. Wait a minute and try again."), cookies: [] };
    return { result: failure("INTERNAL", "Sign-in is unavailable right now. Try again."), cookies: [] };
  }

  const lookup = await loadProfile(cfg, tokens.data.access_token, tokens.data.user.id, deps);
  if (lookup.kind === "error" || lookup.kind === "unauthorized") return { result: failure("INTERNAL", "Sign-in is unavailable right now. Try again."), cookies: [] };
  if (lookup.kind === "none" || !lookup.profile.active) {
    await revoke(cfg, tokens.data.access_token, deps);
    return { result: failure("FORBIDDEN", NO_ACCESS_ERROR), cookies: CLEAR_COOKIES };
  }
  const expiresAt = new Date(now.getTime() + tokens.data.expires_in * 1000);
  return { result: { ok: true, status: 200, data: toSession(lookup.profile, expiresAt) }, cookies: sessionCookies(tokens.data) };
}

/** GET /api/auth/session: the current session, or `null` when signed out (200 either way). */
export async function getSession(request: Request, deps: AuthDeps = {}): Promise<AuthOutcome<Session | null>> {
  const { caller, cookies, error } = await getCaller(request, deps);
  if (error) return { result: error, cookies };
  return { result: { ok: true, status: 200, data: caller ? toSession(caller.profile, caller.expiresAt) : null }, cookies };
}

/** GET /api/auth/profile: the caller's own profile; 401 when signed out. */
export async function getProfile(request: Request, deps: AuthDeps = {}): Promise<AuthOutcome<Profile>> {
  const { caller, cookies, error } = await getCaller(request, deps);
  if (error) return { result: error, cookies };
  if (!caller) return { result: failure("UNAUTHENTICATED", "Sign in to continue."), cookies };
  return { result: { ok: true, status: 200, data: caller.profile }, cookies };
}

/** POST /api/auth/sign-out: revokes the Supabase session (best effort) and always clears the cookies. */
export async function signOut(request: Request, deps: AuthDeps = {}): Promise<AuthOutcome<null>> {
  const cfg = config(deps.env ?? process.env);
  const access = readCookie(request, ACCESS_COOKIE);
  if (cfg && access) await revoke(cfg, access, deps);
  return { result: { ok: true, status: 200, data: null }, cookies: CLEAR_COOKIES };
}

export function serializeCookie(change: CookieChange, secure: boolean): string {
  return [
    `${change.name}=${encodeURIComponent(change.value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(change.maxAge))}`,
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

/** JSON response in the contract shape, with the cookie changes applied. Cookies are Secure on https. */
export function authResponse<T>(request: Request, outcome: AuthOutcome<T>): Response {
  const { result, cookies } = outcome;
  const headers = new Headers({ "Cache-Control": "no-store", "Content-Type": "application/json" });
  const secure = new URL(request.url).protocol === "https:";
  for (const change of cookies) headers.append("Set-Cookie", serializeCookie(change, secure));
  return new Response(JSON.stringify(result.ok ? result.data : { error: result.error }), { status: result.status, headers });
}
