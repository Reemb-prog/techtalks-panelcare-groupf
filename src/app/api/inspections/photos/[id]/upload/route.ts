// POST /api/inspections/photos/:id/upload (PC-S2-07): one-time signed upload URL for a registered photo.
import { createPhotoUpload } from "../../../../../../lib/services/inspections/service";
import { toResponse } from "../../../../../../lib/services/inspections/supabase";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return toResponse(await createPhotoUpload(request, (await context.params).id));
}
