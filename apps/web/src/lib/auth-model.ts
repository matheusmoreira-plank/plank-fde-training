// The roles, each granting everything below it: the public, signed in as
// no one, reads what customers may; a viewer reads; an agent also acts; an
// admin also administers. Shared with the pages, which offer a control
// only to a role that can use it (permits).
export const ROLES = ["public", "viewer", "agent", "admin"] as const;
export type Role = (typeof ROLES)[number];
export type StaffRole = Exclude<Role, "public">;

export const permits = (has: Role, needs: Role): boolean =>
  ROLES.indexOf(has) >= ROLES.indexOf(needs);

export type User = {
  id: string;
  name: string;
  kind: "person" | "service";
  role: StaffRole;
};

// The cookie that holds a browser's session token.
export const SESSION_COOKIE = "workbot_session";

// Where a sign-in returns to: the path asked for, only when it stays on
// this site, else the admin's overview. A browser reads /\evil.example as
// //evil.example, so the path is resolved as a URL, not checked by its
// first character.
export function safeNext(next: string | null | undefined): string {
  if (!next) return "/admin";
  const base = "https://workbot.invalid";
  try {
    const url = new URL(next, base);
    return url.origin === base ? `${url.pathname}${url.search}` : "/admin";
  } catch {
    return "/admin";
  }
}
