// GET /api/technicians (PC-S2-06): coordinators only, for assignment.
import { listTechnicians, toResponse } from "../../../lib/services/dispatch/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return toResponse(await listTechnicians(request));
}
