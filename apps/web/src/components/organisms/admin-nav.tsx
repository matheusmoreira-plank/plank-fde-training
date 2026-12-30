import { ENTITY_PAGES } from "@/lib/generated/pages";
import { NavLink } from "@/components/molecules/nav-link";

const links = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/inbox", label: "Inbox" },
  { href: "/admin/traces", label: "Traces" },
  { href: "/admin/evals", label: "Evals" },
  { href: "/admin/tickets", label: "Tickets" },
  { href: "/admin/prompts", label: "Prompts" },
  { href: "/admin/assistant", label: "Assistant" },
  { href: "/admin/settings", label: "Settings" },
  { href: "/admin/users", label: "Users" },
  // The generated entities' pages (content/entities/, pnpm generate).
  ...ENTITY_PAGES,
];

// A row that wraps on a narrow screen, and a column from sm up.
export function AdminNav() {
  return (
    <nav
      aria-label="Admin"
      className="flex flex-wrap gap-1 border-b pb-3 sm:flex-col sm:flex-nowrap sm:border-b-0 sm:border-r sm:pb-0 sm:pr-4"
    >
      {links.map((link) => (
        <NavLink key={link.href} {...link} />
      ))}
    </nav>
  );
}
