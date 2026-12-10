import { NextRequest } from "next/server";
import { createCustomer, listCustomers, response } from "@/lib/services/registry/service";

export async function GET(request: NextRequest) { return response(await listCustomers(request)); }
export async function POST(request: NextRequest) { return response(await createCustomer(request)); }
