"use client";

/**
 * Shared data access for the screens (PC-S1-05, live sign-in PC-S2-02).
 *
 *   const { adapters, auth, dataVersion } = useAdapters();
 *   useEffect(() => { adapters.registry.listCustomers().then(...) }, [adapters, dataVersion]);
 *
 * Two modes:
 * - "live" (NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY set): sign-in, session and sign-out go to the
 *   real /api/auth routes (httpOnly cookies, role from the database). Screens that their owners have not yet
 *   switched to real adapters keep using the mock data adapters, signed in to the same role.
 * - "mock": the S1 demo role buttons. MOCKS ARE NOT SECURITY.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createMockAdapters, type MockScenario } from "@/lib/adapters";
import { createApiAuthAdapter } from "@/lib/auth/client";
import { isLiveAuthConfigured } from "@/lib/auth/live";
import type { Adapters, ApiResult, Role, Session, SignInRequest } from "@/types";
import { browserStorage, restoreMockSession, writeMockRole, writeMockScenario } from "./mock-session";

export type AuthState = { status: "loading" } | { status: "signed-out" } | { status: "signed-in"; session: Session };
/** @deprecated kept for existing imports; use AuthState. */
export type MockAuthState = AuthState;

export interface AdaptersContextValue {
  adapters: Adapters;
  auth: AuthState;
  /** "live": real Supabase sign-in. "mock": S1 demo roles. */
  mode: "live" | "mock";
  /** Mock data scenario (ok, empty, slow, error, denied). Dev/demo only. */
  scenario: MockScenario;
  setScenario(scenario: MockScenario): void;
  /** Increments when the data source changes; include it in data-fetching effect dependencies. */
  dataVersion: number;
  /** LIVE: real sign-in with email and password. */
  signIn(request: SignInRequest): Promise<ApiResult<Session>>;
  /** MOCK only: starts a demo session for the role. Not authentication. */
  signInAs(role: Role): Session;
  signOut(): void;
}

const AdaptersContext = createContext<AdaptersContextValue | null>(null);

export function AdaptersProvider({ children }: { children: ReactNode }) {
  const [live] = useState(isLiveAuthConfigured);
  const [{ adapters: mockAdapters, controls }] = useState(() => createMockAdapters());
  const [apiAuth] = useState(() => createApiAuthAdapter());
  const [auth, setAuth] = useState<AuthState>({ status: "loading" });
  const [scenario, setScenarioState] = useState<MockScenario>("ok");
  const [dataVersion, setDataVersion] = useState(0);

  const adapters = useMemo<Adapters>(() => (live ? { ...mockAdapters, auth: apiAuth } : mockAdapters), [live, mockAdapters, apiAuth]);

  /** Live mode: keep the not-yet-switched mock screens on the same role as the real session. */
  const mirrorToMock = useCallback(
    (session: Session | null) => {
      if (!session) {
        controls.signOut();
        return;
      }
      try {
        controls.signInAs(session.role);
      } catch {
        controls.signOut();
      }
    },
    [controls],
  );

  const refreshLiveSession = useCallback(async () => {
    const result = await apiAuth.getSession();
    if (result.ok && result.data) {
      mirrorToMock(result.data);
      setAuth({ status: "signed-in", session: result.data });
    } else if (result.ok || result.status === 401) {
      mirrorToMock(null);
      setAuth({ status: "signed-out" });
    }
    // A network or server error keeps the current state; the next check retries.
  }, [apiAuth, mirrorToMock]);

  // Restore after mount: cookies (live) and sessionStorage (mock) are not read during the server render.
  useEffect(() => {
    if (live) {
      void refreshLiveSession().then(() => setAuth((current) => (current.status === "loading" ? { status: "signed-out" } : current)));
      // An expired or revoked session is noticed when the tab becomes visible again.
      const onVisible = () => {
        if (document.visibilityState === "visible") void refreshLiveSession();
      };
      document.addEventListener("visibilitychange", onVisible);
      return () => document.removeEventListener("visibilitychange", onVisible);
    }
    const storage = browserStorage();
    const session = restoreMockSession(storage, controls);
    setScenarioState(controls.getScenario());
    setAuth(session ? { status: "signed-in", session } : { status: "signed-out" });
    return undefined;
  }, [live, controls, refreshLiveSession]);

  const setScenario = useCallback(
    (next: MockScenario) => {
      controls.setScenario(next);
      writeMockScenario(browserStorage(), next);
      setScenarioState(next);
      setDataVersion((value) => value + 1);
    },
    [controls],
  );

  const signIn = useCallback(
    async (request: SignInRequest) => {
      const result = await apiAuth.signIn(request);
      if (result.ok) {
        mirrorToMock(result.data);
        setAuth({ status: "signed-in", session: result.data });
        setDataVersion((value) => value + 1);
      }
      return result;
    },
    [apiAuth, mirrorToMock],
  );

  const signInAs = useCallback(
    (role: Role) => {
      if (live) throw new Error("Demo roles are disabled when real sign-in is configured.");
      const session = controls.signInAs(role);
      writeMockRole(browserStorage(), role);
      setAuth({ status: "signed-in", session });
      return session;
    },
    [live, controls],
  );

  const signOut = useCallback(() => {
    if (live) void apiAuth.signOut();
    controls.signOut();
    writeMockRole(browserStorage(), null);
    setAuth({ status: "signed-out" });
  }, [live, apiAuth, controls]);

  const value = useMemo(
    () => ({ adapters, auth, mode: (live ? "live" : "mock") as "live" | "mock", scenario, setScenario, dataVersion, signIn, signInAs, signOut }),
    [adapters, auth, live, scenario, setScenario, dataVersion, signIn, signInAs, signOut],
  );
  return <AdaptersContext.Provider value={value}>{children}</AdaptersContext.Provider>;
}

export function useAdapters(): AdaptersContextValue {
  const value = useContext(AdaptersContext);
  if (!value) throw new Error("useAdapters() must be used inside <AdaptersProvider>.");
  return value;
}
