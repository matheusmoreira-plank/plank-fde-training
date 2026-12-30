// Written by pnpm generate from content/entities/location.json: don't edit it.
import { z } from "zod";
import { query } from "@/lib/db";

// Locations, as pnpm generate wrote them from content/entities/location.json.

export const locationInput = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter the name.")
    .max(120, "Keep the name to 120 characters or fewer."),
  city: z
    .string()
    .trim()
    .min(1, "Enter the city.")
    .max(80, "Keep the city to 80 characters or fewer."),
  address: z
    .string()
    .trim()
    .max(500, "Keep the address to 500 characters or fewer.")
    .optional(),
  kind: z
    .enum(["office", "warehouse", "store"], { error: "Pick the kind." })
    .default("office"),
  desks: z.number({ error: "Give the desks as a number." }).optional(),
  open: z.boolean().default(true),
});
export type LocationInput = z.input<typeof locationInput>;

export const location = z.object({
  id: z.uuid(),
  name: z.string(),
  city: z.string(),
  address: z.string().nullable(),
  kind: z.enum(["office", "warehouse", "store"]),
  desks: z.number().nullable(),
  open: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type Location = z.infer<typeof location>;

const COLUMNS = `id, "name", "city", "address", "kind", "desks", "open", to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "createdAt"`;

export type CreateLocationResult =
  | { ok: true; location: Location }
  | { ok: false; errors: Record<string, string[]> };

// Creates one from what the form or the API sent, or gives the field errors.
export async function createLocation(
  input: unknown,
): Promise<CreateLocationResult> {
  const parsed = locationInput.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: z.flattenError(parsed.error).fieldErrors };
  }
  const given = parsed.data;
  const [row] = await query(
    `insert into locations ("name", "city", "address", "kind", "desks", "open") values ($1, $2, $3, $4, $5, $6) returning ${COLUMNS}`,
    [
      given.name ?? null,
      given.city ?? null,
      given.address ?? null,
      given.kind ?? null,
      given.desks ?? null,
      given.open ?? null,
    ],
  );
  return { ok: true, location: location.parse(row) };
}

// The latest, newest first.
export async function listLocations(limit = 200): Promise<Location[]> {
  const rows = await query(
    `select ${COLUMNS} from locations order by seq desc limit $1`,
    [limit],
  );
  return rows.map((row) => location.parse(row));
}
