// POST /api/maintenance/generate: manual scheduler run, coordinators only (checked by the database).
import { runManualGeneration, toResponse } from "../../../../lib/scheduler/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return toResponse(await runManualGeneration(request));
}
