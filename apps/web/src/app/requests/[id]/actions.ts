"use server";

import { refresh } from "next/cache";
import { track } from "@/lib/analytics";
import { updateRequestStatus } from "@/lib/requests";

// Bound to an id and a status by each button, so the form sends no fields.
// Both arguments still arrive from the client, and updateRequestStatus
// rejects any it doesn't know.
export async function setStatus(id: string, status: string): Promise<void> {
  const updated = await updateRequestStatus(id, status);
  if (!updated) return;

  await track("request_status_changed", {
    requestId: updated.id,
    team: updated.team,
    status: updated.status,
  });
  // refresh() reruns the page on the server, so it shows the new status.
  refresh();
}
