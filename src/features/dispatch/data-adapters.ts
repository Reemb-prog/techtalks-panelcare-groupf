"use client";

/**
 * Real data for the dispatch and planner screens (PC-S2-06). When the app is built with the public Supabase settings,
 * dispatch, plans/generation and registry lookups go to the real API routes; otherwise the S1 mock adapters stay.
 * Same switch as the registry screens (PC-S2-03).
 */
import { useMemo } from "react";
import { useAdapters } from "@/components/layout/adapters-provider";
import { createApiDispatchAdapter, createApiMaintenanceAdapter } from "@/lib/services/dispatch/client";
import { createApiRegistryAdapter } from "@/lib/services/registry/api-adapter";
import type { Adapters } from "@/types";

export const liveDataConfigured = (): boolean =>
  process.env.NEXT_PUBLIC_PANELCARE_API === "true" || Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL);

export function useDataAdapters(): Adapters {
  const { adapters } = useAdapters();
  return useMemo(
    () =>
      liveDataConfigured()
        ? { ...adapters, dispatch: createApiDispatchAdapter(), maintenance: createApiMaintenanceAdapter(), registry: createApiRegistryAdapter() }
        : adapters,
    [adapters],
  );
}
