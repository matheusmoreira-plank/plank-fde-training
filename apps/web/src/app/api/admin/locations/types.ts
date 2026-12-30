// Written by pnpm generate from content/entities/location.json: don't edit it.
import { z } from "zod";
import { location, locationInput } from "@/lib/generated/locations";

// The contract of /api/admin/locations, from content/entities/location.json.

export const createLocationBody = locationInput;
export const listLocationsResponse = z.object({ locations: z.array(location) });
export const createLocationResponse = z.object({ location });
export const errorResponse = z.object({
  error: z.string(),
  errors: z.record(z.string(), z.array(z.string())),
});
