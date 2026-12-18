"use server";

import { redirect } from "next/navigation";
import type {
  RequestFormState,
  RequestFormValues,
} from "@/components/organisms/request-form";
import { track } from "@/lib/analytics";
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
    // The names of the fields that failed, never what was typed in them.
    // The team and priority go along when they passed, as on every later
    // step, so failures can be broken down by team.
    await track("request_submit_failed", {
      fields: Object.keys(result.errors).sort().join(","),
      ...(!result.errors.team && { team: values.team }),
      ...(!result.errors.priority && { priority: values.priority }),
    });
    return { errors: result.errors, values };
  }

  const { request } = result;
  await track("request_submitted", {
    requestId: request.id,
    team: request.team,
    priority: request.priority,
  });

  // redirect throws, so nothing after it runs.
  redirect("/requests");
}
