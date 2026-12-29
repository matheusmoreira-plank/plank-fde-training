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
];

export function AdminNav() {
  return (
    <nav
      aria-label="Admin"
      className="flex gap-1 border-b pb-3 sm:flex-col sm:border-b-0 sm:border-r sm:pb-0 sm:pr-4"
    >
      {links.map((link) => (
        <NavLink key={link.href} {...link} />
      ))}
    </nav>
  );
}
