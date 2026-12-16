"use server";

import { refresh } from "next/cache";
import { updateRequestStatus } from "@/lib/requests";

// Bound to an id and a status by each button, so the form sends no fields.
// Both arguments still arrive from the client, and updateRequestStatus
// rejects any it doesn't know.
export async function setStatus(id: string, status: string): Promise<void> {
  const updated = await updateRequestStatus(id, status);
  // refresh() reruns the page on the server, so it shows the new status.
  if (updated) refresh();
}
