// Written by pnpm generate from content/entities/location.json: don't edit it.
import { connection } from "next/server";
import { authorized } from "@/lib/auth";
import { createLocation, listLocations } from "@/lib/generated/locations";
import {
  createLocationResponse,
  errorResponse,
  listLocationsResponse,
} from "./types";

export async function GET(request: Request) {
  await connection();
  const caller = await authorized(request, "viewer");
  if (caller instanceof Response) return caller;
  const locations = await listLocations();
  return Response.json(listLocationsResponse.parse({ locations }));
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
  const result = await createLocation(body);
  if (!result.ok) {
    return Response.json(
      errorResponse.parse({ error: "Invalid location", errors: result.errors }),
      { status: 400 },
    );
  }
  return Response.json(
    createLocationResponse.parse({ location: result.location }),
    {
      status: 201,
    },
  );
}
