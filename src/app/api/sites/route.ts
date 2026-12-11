import { NextRequest } from "next/server";
import { createSite, response } from "@/lib/services/registry/service";

export async function POST(request: NextRequest) { return response(await createSite(request)); }
