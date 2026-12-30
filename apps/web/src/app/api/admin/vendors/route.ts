// Written by pnpm generate from content/entities/vendor.json: don't edit it.
import { connection } from "next/server";
import { authorized } from "@/lib/auth";
import { createVendor, listVendors } from "@/lib/generated/vendors";
import {
  createVendorResponse,
  errorResponse,
  listVendorsResponse,
} from "./types";

export async function GET(request: Request) {
  await connection();
  const caller = await authorized(request, "viewer");
  if (caller instanceof Response) return caller;
  const vendors = await listVendors();
  return Response.json(listVendorsResponse.parse({ vendors }));
}

export async function POST(request: Request) {
  const caller = await authorized(request, "agent");
  if (caller instanceof Response) return caller;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      errorResponse.parse({ error: "Body is not JSON", errors: {} }),
      { status: 400 },
    );
  }
  const result = await createVendor(body);
  if (!result.ok) {
    return Response.json(
      errorResponse.parse({ error: "Invalid vendor", errors: result.errors }),
      { status: 400 },
    );
  }
  return Response.json(createVendorResponse.parse({ vendor: result.vendor }), {
    status: 201,
  });
}
