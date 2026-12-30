"use server";

import { requireUser } from "@/lib/auth";

import type { ActionButtonState } from "@/components/molecules/action-button";
import { inngest } from "@/inngest/client";
import { watchRequested } from "@/inngest/events";

// Runs the hourly check on the traces now, by sending the event it also
// starts on. The run writes any alert a moment later.
export async function runWatch(): Promise<ActionButtonState> {
  await requireUser("agent");
  try {
    await inngest.send(watchRequested.create({}));
  } catch (cause) {
    return {
      error: `WorkBot couldn't start the check: ${cause instanceof Error ? cause.message : String(cause)}`,
    };
  }
  return {
    done: "The check is running; any alert shows up below.",
    at: Date.now(),
  };
}
