// GET /api/reports/:id (PC-S2-07): coordinator, or the job's technician; otherwise 404.
import { toResponse } from "../../../../lib/services/inspections/supabase";
import { getReport } from "../../../../lib/services/reports/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return toResponse(await getReport(request, (await context.params).id));
}
