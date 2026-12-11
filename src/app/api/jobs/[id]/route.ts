// GET/PATCH /api/jobs/:id (PC-S2-06): read a visible job; one action per PATCH with expectedVersion.
import { getJob, toResponse, updateJob } from "../../../../lib/services/dispatch/service";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  return toResponse(await getJob(request, (await context.params).id));
}

export async function PATCH(request: Request, context: Context) {
  return toResponse(await updateJob(request, (await context.params).id));
}
