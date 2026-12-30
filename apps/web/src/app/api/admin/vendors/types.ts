// Written by pnpm generate from content/entities/vendor.json: don't edit it.
import { z } from "zod";
import { vendor, vendorInput } from "@/lib/generated/vendors";

// The contract of /api/admin/vendors, from content/entities/vendor.json.

export const createVendorBody = vendorInput;
export const listVendorsResponse = z.object({ vendors: z.array(vendor) });
export const createVendorResponse = z.object({ vendor });
export const errorResponse = z.object({
  error: z.string(),
  errors: z.record(z.string(), z.array(z.string())),
});
