import { NextRequest } from "next/server";
import { getCustomer, response } from "@/lib/services/registry/service";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return response(await getCustomer(request, (await context.params).id));
}
