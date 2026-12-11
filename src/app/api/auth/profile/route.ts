// GET /api/auth/profile (PC-S2-02).
import { authResponse, getProfile } from "../../../../lib/auth/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return authResponse(request, await getProfile(request));
}
