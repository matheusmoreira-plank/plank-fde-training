import { AsyncLocalStorage } from "node:async_hooks";
import type { Role } from "@/lib/auth-model";

// The role a tool call acts with (src/lib/tool.ts), which every tool checks
// itself, below whatever the model was told: the chat sets the caller's,
// from the signed-in request; a terminal program runs as the operator, an
// admin, as it already holds the database. With neither, the role is the
// public's, so code that forgets a role fails closed.
const roles = new AsyncLocalStorage<{ role: Role; userId?: string }>();
let operator: Role | undefined;

// Runs fn's tool calls with the role, and the signed-in user's id, whose
// own integration tokens they use (src/lib/github.ts).
export function actingAs<T>(role: Role, fn: () => T, userId?: string): T {
  return roles.run({ role, userId }, fn);
}

export function currentRole(): Role {
  return roles.getStore()?.role ?? operator ?? "public";
}

export function currentUserId(): string | undefined {
  return roles.getStore()?.userId;
}

// For a terminal program: its tools act as an admin.
export function asOperator(): void {
  operator = "admin";
}
