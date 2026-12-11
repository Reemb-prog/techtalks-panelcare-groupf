// GET/PATCH /api/maintenance-plans/:id (PC-S2-04). PATCH needs expectedVersion; a stale version returns 409.
import { getPlan, toResponse, updatePlan } from "../../../../lib/services/plans/service";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  return toResponse(await getPlan(request, (await context.params).id));
}

export async function PATCH(request: Request, context: Context) {
  return toResponse(await updatePlan(request, (await context.params).id));
}
