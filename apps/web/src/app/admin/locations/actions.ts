// Written by pnpm generate from content/entities/location.json: don't edit it.
"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { createLocation } from "@/lib/generated/locations";

// Adds one from the form. A field left empty isn't sent, so its default
// applies; the API refuses what the form can't, and names the field.
export async function addLocation(formData: FormData): Promise<void> {
  await requireUser("agent");
  const text = (name: string) => {
    const value = formData.get(name);
    return typeof value === "string" && value.trim() !== "" ? value : undefined;
  };
  const result = await createLocation({
    name: text("name"),
    city: text("city"),
    address: text("address"),
    kind: text("kind"),
    desks: text("desks") === undefined ? undefined : Number(text("desks")),
    open: formData.has("open"),
  });
  if (!result.ok) {
    throw new Error(Object.values(result.errors).flat().join(" "));
  }
  revalidatePath("/admin/locations");
}
