// GET /api/checklist-template (PC-S2-07): the current checklist template, for any signed-in PanelCare user.
import { getChecklistTemplate } from "../../../lib/services/inspections/service";
import { toResponse } from "../../../lib/services/inspections/supabase";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return toResponse(await getChecklistTemplate(request));
}
