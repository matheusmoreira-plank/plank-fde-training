import Link from "next/link";
import { Button } from "@/components/atoms/button";

export function SiteHeader() {
  return (
    <header className="border-b">
      <div className="mx-auto flex h-14 w-full max-w-3xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link href="/" className="font-semibold tracking-tight">
          WorkBot
        </Link>
        <nav aria-label="Main" className="flex items-center gap-1">
          <Button asChild variant="ghost" size="sm">
            <Link href="/chat">Chat</Link>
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
      </div>
    </header>
  );
}
