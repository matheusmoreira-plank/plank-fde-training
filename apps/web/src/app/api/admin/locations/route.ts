// Written by pnpm generate from content/entities/location.json: don't edit it.
import { connection } from "next/server";
import { createLocation, listLocations } from "@/lib/generated/locations";
import {
  createLocationResponse,
  errorResponse,
  listLocationsResponse,
} from "./types";

export async function GET() {
  await connection();
  const locations = await listLocations();
  return Response.json(listLocationsResponse.parse({ locations }));
}

export async function POST(request: Request) {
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
