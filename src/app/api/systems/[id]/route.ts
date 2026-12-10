import { NextRequest } from "next/server";
import { getSystem, response } from "@/lib/services/registry/service";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return response(await getSystem(request, (await context.params).id));
}
