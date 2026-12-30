"use server";

import { refresh } from "next/cache";
import type { ActionButtonState } from "@/components/molecules/action-button";
import { inngest } from "@/inngest/client";
import { eventsDeliverRequested } from "@/inngest/events";
import { requireUser } from "@/lib/auth";
import { sendBack } from "@/lib/send-back";

// Sends a dead letter back, once, for an admin.
export async function sendBackLetter(id: string): Promise<ActionButtonState> {
  const admin = await requireUser("admin", "/admin/jobs");
  const result = await sendBack(id, admin.name);
  if (!result.ok) return { error: result.error };
  refresh();
  return { done: "Sent back.", at: Date.now() };
}

// Delivers the domain events now, rather than at the next 5 minutes.
export async function deliverNow(): Promise<ActionButtonState> {
  await requireUser("agent", "/admin/jobs");
  try {
    await inngest.send(eventsDeliverRequested.create({}));
  } catch (cause) {
    return {
      error: `WorkBot couldn't start the delivery: ${cause instanceof Error ? cause.message : String(cause)}`,
    };
  }
  return { done: "Delivering.", at: Date.now() };
}
