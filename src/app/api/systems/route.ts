import { NextRequest } from "next/server";
import { createSystem, listSystems, response } from "@/lib/services/registry/service";

export async function GET(request: NextRequest) { return response(await listSystems(request)); }
export async function POST(request: NextRequest) { return response(await createSystem(request)); }
