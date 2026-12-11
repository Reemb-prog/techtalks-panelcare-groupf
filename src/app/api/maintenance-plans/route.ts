// GET/POST /api/maintenance-plans (PC-S2-04). Coordinators only; enforced on the server and by RLS.
import { createPlan, listPlans, toResponse } from "../../../lib/services/plans/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return toResponse(await listPlans(request));
}

export async function POST(request: Request) {
  return toResponse(await createPlan(request));
}
