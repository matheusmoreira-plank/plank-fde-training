import Link from "next/link";
import { Button } from "@/components/atoms/button";

export type FilterLink = { href: string; label: string; active: boolean };

// A row of links that narrow a list. The active one is marked the way the
// admin nav marks the current page.
export function FilterLinks({
  label,
  links,
}: {
  label: string;
  links: FilterLink[];
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-1">
      {links.map((link) => (
        <Button
          key={link.href}
          asChild
          variant={link.active ? "secondary" : "ghost"}
          size="sm"
        >
          <Link
            href={link.href}
            aria-current={link.active ? "page" : undefined}
          >
            {link.label}
          </Link>
        </Button>
      ))}
    </nav>
  );
}
