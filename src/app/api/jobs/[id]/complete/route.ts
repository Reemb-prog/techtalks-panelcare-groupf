// POST /api/jobs/:id/complete (PC-S2-06 route, PC-S2-07 service): the assigned technician completes an in-progress
// visit. One transaction, one report per job; repeating the same idempotencyKey returns the same report.
import { completeJob } from "../../../../../lib/services/inspections/service";
import { toResponse } from "../../../../../lib/services/inspections/supabase";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return toResponse(await completeJob(request, (await context.params).id));
}
