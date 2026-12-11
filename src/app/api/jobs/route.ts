// GET /api/jobs (PC-S2-06): coordinators see all jobs; technicians only their own, whatever the filters.
import { listJobs, toResponse } from "../../../lib/services/dispatch/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return toResponse(await listJobs(request));
}
