import { NextRequest } from "next/server";
import { createComponent, response } from "@/lib/services/registry/service";

export async function POST(request: NextRequest) { return response(await createComponent(request)); }
