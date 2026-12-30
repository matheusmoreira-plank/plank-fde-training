"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { Button } from "@/components/atoms/button";

type NavLinkProps = { href: string; label: string };

function Item({ href, label, active }: NavLinkProps & { active: boolean }) {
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

function Active(props: NavLinkProps) {
  return <Item {...props} active={usePathname() === props.href} />;
}

// The one Client Component in the admin shell: it reads the current path to
// mark the active link. Under a route whose params aren't known at build,
// such as a sheet's page, the path is read at request time, so the shell
// holds the link unmarked until then.
export function NavLink(props: NavLinkProps) {
  return (
    <Suspense fallback={<Item {...props} active={false} />}>
      <Active {...props} />
    </Suspense>
  );
}
