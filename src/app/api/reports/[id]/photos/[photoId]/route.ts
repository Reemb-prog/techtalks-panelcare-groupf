// GET /api/reports/:id/photos/:photoId (PC-S2-07): redirects to a 60-second signed URL for a photo in that report.
import { getReportPhotoUrl, photoRedirect } from "../../../../../../lib/services/reports/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string; photoId: string }> }) {
  const { id, photoId } = await context.params;
  return photoRedirect(await getReportPhotoUrl(request, id, photoId));
}
