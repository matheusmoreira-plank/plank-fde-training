// Written by pnpm generate from content/entities/vendor.json: don't edit it.
"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { createVendor } from "@/lib/generated/vendors";

// Adds one from the form. A field left empty isn't sent, so its default
// applies; the API refuses what the form can't, and names the field.
export async function addVendor(formData: FormData): Promise<void> {
  await requireUser("agent");
  const text = (name: string) => {
    const value = formData.get(name);
    return typeof value === "string" && value.trim() !== "" ? value : undefined;
  };
  const result = await createVendor({
    name: text("name"),
    email: text("email"),
    phone: text("phone"),
    category: text("category"),
    preferred: formData.has("preferred"),
  });
  if (!result.ok) {
    throw new Error(Object.values(result.errors).flat().join(" "));
  }
  revalidatePath("/admin/vendors");
}
