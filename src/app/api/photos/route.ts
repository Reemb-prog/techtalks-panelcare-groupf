// POST /api/photos (PC-S2-07): the job's technician registers photo metadata on an open job.
import { registerPhoto } from "../../../lib/services/inspections/service";
import { toResponse } from "../../../lib/services/inspections/supabase";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return toResponse(await registerPhoto(request));
}
