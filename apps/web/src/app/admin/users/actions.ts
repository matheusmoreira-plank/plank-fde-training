"use server";

import { revalidatePath } from "next/cache";
import type { ActionButtonState } from "@/components/molecules/action-button";
import { createUser, issueKey, requireUser, revokeKey } from "@/lib/auth";

const ROLES = ["viewer", "agent", "admin"] as const;

// Adds a person or a service with a role, and shows its first key once.
export async function addUser(
  _state: ActionButtonState,
  formData: FormData,
): Promise<ActionButtonState> {
  await requireUser("admin");
  const name = String(formData.get("name") ?? "").trim();
  const role = ROLES.find((entry) => entry === formData.get("role"));
  const kind = formData.get("kind") === "service" ? "service" : "person";
  if (!name || !role) return { error: "Give a name and a role." };
  const user = await createUser({ name, role, kind });
  const { key } = await issueKey(user.id);
  revalidatePath("/admin/users");
  return { done: `${name}'s key, shown this once: ${key}` };
}

// Issues another key, so a service moves to it before the old one goes.
export async function issueKeyFor(
  userId: string,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- useActionState passes it
  _state: ActionButtonState,
): Promise<ActionButtonState> {
  await requireUser("admin");
  const { key } = await issueKey(userId);
  revalidatePath("/admin/users");
  return { done: `A new key, shown this once: ${key}` };
}

export async function revokeKeyById(
  keyId: string,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- useActionState passes it
  _state: ActionButtonState,
): Promise<ActionButtonState> {
  await requireUser("admin");
  const revoked = await revokeKey(keyId);
  revalidatePath("/admin/users");
  return revoked
    ? { done: "Revoked." }
    : { error: "That key was revoked already." };
}
