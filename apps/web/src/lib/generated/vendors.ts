// Written by pnpm generate from content/entities/vendor.json: don't edit it.
import { z } from "zod";
import { query } from "@/lib/db";

// Vendors, as pnpm generate wrote them from content/entities/vendor.json.

export const vendorInput = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter the name.")
    .max(120, "Keep the name to 120 characters or fewer."),
  email: z
    .string()
    .trim()
    .max(254, "Keep the email to 254 characters or fewer.")
    .optional(),
  phone: z
    .string()
    .trim()
    .max(40, "Keep the phone to 40 characters or fewer.")
    .optional(),
  category: z
    .enum(["supplies", "services", "software", "facilities"], {
      error: "Pick the category.",
    })
    .default("supplies"),
  preferred: z.boolean().default(false),
});
export type VendorInput = z.input<typeof vendorInput>;

export const vendor = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  category: z.enum(["supplies", "services", "software", "facilities"]),
  preferred: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type Vendor = z.infer<typeof vendor>;

const COLUMNS = `id, "name", "email", "phone", "category", "preferred", to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "createdAt"`;

export type CreateVendorResult =
  | { ok: true; vendor: Vendor }
  | { ok: false; errors: Record<string, string[]> };

// Creates one from what the form or the API sent, or gives the field errors.
export async function createVendor(
  input: unknown,
): Promise<CreateVendorResult> {
  const parsed = vendorInput.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: z.flattenError(parsed.error).fieldErrors };
  }
  const given = parsed.data;
  const [row] = await query(
    `insert into vendors ("name", "email", "phone", "category", "preferred") values ($1, $2, $3, $4, $5) returning ${COLUMNS}`,
    [
      given.name ?? null,
      given.email ?? null,
      given.phone ?? null,
      given.category ?? null,
      given.preferred ?? null,
    ],
  );
  return { ok: true, vendor: vendor.parse(row) };
}

// The latest, newest first.
export async function listVendors(limit = 200): Promise<Vendor[]> {
  const rows = await query(
    `select ${COLUMNS} from vendors order by seq desc limit $1`,
    [limit],
  );
  return rows.map((row) => vendor.parse(row));
}
