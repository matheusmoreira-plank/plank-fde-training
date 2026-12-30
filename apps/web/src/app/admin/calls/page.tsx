import type { Metadata } from "next";
import { Suspense } from "react";
import { CallsWatch } from "@/components/organisms/calls-watch";
import { currentUser } from "@/lib/auth";
import { permits } from "@/lib/auth-model";
import { config } from "@/lib/config";
import { Guarded } from "@/lib/guard";
import { staffToken } from "@/lib/realtime";

export const metadata: Metadata = { title: "Calls" };

function CallsPage() {
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Calls</h1>
        <p className="text-sm text-muted-foreground">
          The voice line&apos;s live calls, from the realtime server
          (docs/execution.md): the caller, the assistant and the team&apos;s
          notes. A viewer watches; an agent can say something into a call.
        </p>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">Connecting…</p>}>
        <Watch />
      </Suspense>
    </>
  );
}

async function Watch() {
  const user = await currentUser();
  const { url, secret } = config.realtime;
  if (!user || !url || !secret) {
    return (
      <p className="text-sm text-muted-foreground">
        The realtime server isn&apos;t configured: run pnpm realtime, and set
        REALTIME_URL and REALTIME_SECRET for this app.
      </p>
    );
  }
  return (
    <CallsWatch
      url={url}
      token={staffToken({ role: user.role, name: user.name }, secret)}
      canSpeak={permits(user.role, "agent")}
    />
  );
}

// For a viewer or above, signed in (src/lib/guard.tsx).
export default function GuardedCallsPage() {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted-foreground">
          Checking who is signed in…
        </p>
      }
    >
      <Guarded role="viewer" path="/admin/calls">
        <CallsPage />
      </Guarded>
    </Suspense>
  );
}
