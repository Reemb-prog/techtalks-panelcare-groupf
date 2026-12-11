// GET /api/auth/session (PC-S2-02).
import { authResponse, getSession } from "../../../../lib/auth/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return authResponse(request, await getSession(request));
}
