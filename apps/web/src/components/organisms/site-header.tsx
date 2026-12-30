import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/atoms/button";

// The header, with the assistant's name, from the customer's file, which
// the layout reads.
export function SiteHeader({
  name = "WorkBot",
  account,
}: {
  name?: string;
  // Who is signed in, or a link to sign in, which the layout reads.
  account?: ReactNode;
}) {
  return (
    <header className="border-b">
      <div className="mx-auto flex h-14 w-full max-w-3xl items-center justify-between gap-2 px-3 sm:px-6">
        <Link href="/" className="font-semibold tracking-tight">
          {name}
        </Link>
        {/* On a phone the links are tighter, so four fit at 320 px; on a
            narrower screen the links scroll rather than the page. Voice and
            Dashboards would make them scroll on most phones, so they show
            from sm up, and a phone reaches them from the landing page. */}
        <nav
          aria-label="Main"
          className="flex min-w-0 items-center overflow-x-auto *:px-1.5 *:text-xs sm:gap-1 sm:*:px-2.5 sm:*:text-[0.8rem]"
        >
          <Button asChild variant="ghost" size="sm">
            <Link href="/chat">Chat</Link>
          </Button>
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="hidden sm:inline-flex"
          >
            <Link href="/voice">Voice</Link>
          </Button>
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="hidden sm:inline-flex"
          >
            <Link href="/dashboards">Dashboards</Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link href="/requests">Requests</Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link href="/policies">Policies</Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link href="/admin">Admin</Link>
          </Button>
        </nav>
        {account}
      </div>
    </header>
  );
}
