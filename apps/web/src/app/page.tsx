import Link from "next/link";
import { Button } from "@/components/atoms/button";

export default function HomePage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-6 px-6 py-16">
      <h1 className="text-4xl font-semibold tracking-tight">WorkBot</h1>
      <p className="max-w-prose text-lg text-muted-foreground">
        WorkBot is an enterprise workflow platform, built one feature at a time
        during Plank&apos;s AI FDE course. Ask its assistant a question in the
        chat, report a problem out loud on the voice line, have it build a
        dashboard from the live requests, or see where this build runs: the
        Settings page lists its environment and commit, and the health check
        returns the same data as JSON.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button asChild>
          <Link href="/chat">Chat with WorkBot</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/voice">Call the voice line</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/dashboards">Build a dashboard</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/admin/settings">Settings</Link>
        </Button>
        <Button asChild variant="outline">
          {/* Plain <a>: a route handler, so no <Link> prefetch. */}
          <a href="/api/health">Health check</a>
        </Button>
      </div>
    </main>
  );
}
