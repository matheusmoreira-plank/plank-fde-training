"use server";

import { refresh } from "next/cache";
import { forget, forgetAll } from "@/lib/memory";
import { visitorId } from "@/lib/visitor";

// The visitor comes from their own cookie on the server, never from the form,
// and forget() scopes the delete by it and takes only a UUID, so no request
// can forget someone else's memory.

// Bound to one memory's id by its button.
export async function forgetMemory(id: string): Promise<void> {
  const visitor = await visitorId();
  if (!visitor) return;
  if (await forget(visitor, id)) refresh();
}

export async function forgetAllMemories(): Promise<void> {
  const visitor = await visitorId();
  if (!visitor) return;
  if ((await forgetAll(visitor)) > 0) refresh();
}
