"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button } from "@/components/atoms/button";

// The one Client Component in the admin shell: it reads the current path to
// mark the active link.
export function NavLink({ href, label }: { href: string; label: string }) {
  const active = usePathname() === href;

  return (
    <Button
      asChild
      variant={active ? "secondary" : "ghost"}
      size="sm"
      className="justify-start"
    >
      <Link href={href} aria-current={active ? "page" : undefined}>
        {label}
      </Link>
    </Button>
  );
}
