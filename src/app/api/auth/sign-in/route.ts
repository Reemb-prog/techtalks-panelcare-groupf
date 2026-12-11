// POST /api/auth/sign-in (PC-S2-02).
import { authResponse, signIn } from "../../../../lib/auth/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return authResponse(request, await signIn(request));
}
