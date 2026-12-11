"use client";

/**
 * Real data for the technician screens (PC-S2-07 follow-up). With the public Supabase settings, job lists and actions
 * go to /api/jobs (PC-S2-06) and checklist, photos, completion and reports to the PC-S2-07 routes. Without them, the
 * S1 mock adapters stay. Same switch as the dispatch and registry screens.
 */
import { useMemo } from "react";
import { useAdapters } from "@/components/layout/adapters-provider";
import { liveDataConfigured, useDataAdapters } from "@/features/dispatch/data-adapters";
import { createApiInspectionsAdapter } from "@/lib/services/inspections/client";
import type { Adapters } from "@/types";

export function useTechnicianAdapters(): Pick<Adapters, "dispatch" | "inspections"> {
  const { adapters } = useAdapters();
  const data = useDataAdapters();
  return useMemo(
    () => ({ dispatch: data.dispatch, inspections: liveDataConfigured() ? createApiInspectionsAdapter() : adapters.inspections }),
    [data, adapters],
  );
}
