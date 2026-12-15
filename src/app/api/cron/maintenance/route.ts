// GET /api/cron/maintenance: daily scheduler run, called by Vercel Cron (vercel.json).
// Vercel sends `Authorization: Bearer $CRON_SECRET`; runCronGeneration checks it in constant time and only then
// uses the server-only service-role key. Any other method gets 405 from Next.js.
import { runCronGeneration, toResponse } from "../../../../lib/scheduler/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return toResponse(await runCronGeneration(request));
}
