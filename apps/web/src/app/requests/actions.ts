"use server";

import { redirect } from "next/navigation";
import type {
  RequestFormState,
  RequestFormValues,
} from "@/components/organisms/request-form";
import { createRequest } from "@/lib/requests";

export async function submitRequest(
  _state: RequestFormState,
  formData: FormData,
): Promise<RequestFormState> {
  const values: RequestFormValues = {
    title: String(formData.get("title") ?? ""),
    details: String(formData.get("details") ?? ""),
    team: String(formData.get("team") ?? ""),
    priority: String(formData.get("priority") ?? ""),
  };

  const result = await createRequest(values);
  if (!result.ok) {
    return { errors: result.errors, values };
  }

  // redirect throws, so nothing after it runs.
  redirect("/requests");
}
