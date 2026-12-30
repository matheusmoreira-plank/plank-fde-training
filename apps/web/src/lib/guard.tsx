import type { ReactNode } from "react";
import { requireUser } from "@/lib/auth";
import type { Role } from "@/lib/auth-model";

// A page's content, rendered only for a caller with at least the role, or
// a redirect to sign in, back to the page (src/lib/auth.ts). The page's
// own data renders inside it, so no data is read before the check.
export async function Guarded({
  role,
  path,
  children,
}: {
  role: Role;
  path: string;
  children: ReactNode;
}) {
  await requireUser(role, path);
  return children;
}
