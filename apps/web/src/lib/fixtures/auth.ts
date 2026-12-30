import { createUser, issueKey } from "@/lib/auth";
import type { StaffRole } from "@/lib/auth-model";

// Headers that sign a test's request in as a new user with the role,
// through a real key, as a service would send it.
export async function bearer(role: StaffRole): Promise<Record<string, string>> {
  const user = await createUser({
    name: `A test ${role}`,
    role,
    kind: "service",
  });
  const { key } = await issueKey(user.id);
  return { authorization: `Bearer ${key}` };
}
