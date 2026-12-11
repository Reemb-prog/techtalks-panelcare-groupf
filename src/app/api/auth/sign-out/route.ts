// POST /api/auth/sign-out (PC-S2-02).
import { authResponse, signOut } from "../../../../lib/auth/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return authResponse(request, await signOut(request));
}
