"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type Session = { user: { name: string; role: string } | null };

// Who is signed in, asked of /api/session in the browser, so a static page
// stays static: the name and role, or a link to sign in.
export function AccountLink() {
  const [session, setSession] = useState<Session | undefined>();
  useEffect(() => {
    let live = true;
    fetch("/api/session")
      .then((response) => response.json() as Promise<Session>)
      .then((next) => live && setSession(next))
      .catch(() => live && setSession({ user: null }));
    return () => {
      live = false;
    };
  }, []);
  if (!session) return null;
  return session.user ? (
    <span className="shrink-0 text-xs text-muted-foreground">
      {session.user.name} · {session.user.role}
    </span>
  ) : (
    <Link href="/sign-in" className="shrink-0 text-xs text-muted-foreground">
      Sign in
    </Link>
  );
}
