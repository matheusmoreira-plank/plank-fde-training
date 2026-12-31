import { ENTITY_PAGES } from "@/lib/generated/pages";
import { NavLink } from "@/components/molecules/nav-link";
import { permits, type Role } from "@/lib/auth-model";

const links: { href: string; label: string; role?: Role }[] = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/inbox", label: "Inbox" },
  { href: "/admin/traces", label: "Traces" },
  { href: "/admin/evals", label: "Evals" },
  { href: "/admin/tickets", label: "Tickets" },
  { href: "/admin/sheets", label: "Sheets" },
  { href: "/admin/channels", label: "Channels", role: "agent" },
  { href: "/admin/jobs", label: "Jobs", role: "agent" },
  { href: "/admin/growth", label: "Growth", role: "agent" },
  { href: "/admin/calls", label: "Calls" },
  { href: "/admin/prompts", label: "Prompts", role: "admin" },
  { href: "/admin/assistant", label: "Assistant" },
  { href: "/admin/settings", label: "Settings", role: "admin" },
  { href: "/admin/users", label: "Users", role: "admin" },
  // The generated entities' pages (content/entities/, pnpm generate).
  ...ENTITY_PAGES,
];

// A row that wraps on a narrow screen, and a column from sm up.
// The links the role can open: an admin's pages only for an admin. The
// pages check the role themselves.
export function AdminNav({ role = "viewer" }: { role?: Role }) {
  return (
    <nav
      aria-label="Admin"
      className="flex flex-wrap gap-1 border-b pb-3 sm:flex-col sm:flex-nowrap sm:border-b-0 sm:border-r sm:pb-0 sm:pr-4"
    >
      {links
        .filter((link) => permits(role, link.role ?? "viewer"))
        .map((link) => (
          <NavLink key={link.href} href={link.href} label={link.label} />
        ))}
    </nav>
  );
}
