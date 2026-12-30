import { Guarded } from "@/lib/guard";
import { Suspense } from "react";
import type { Metadata } from "next";
import { Chat } from "@/components/organisms/chat";

export const metadata: Metadata = {
  title: "Assistant",
};

// The console's assistant: the chat from /chat, on the same route
// handler, in a panel of the console. Its own conversation id keeps its
// conversation apart from the public page's. It isn't stored: Next.js keeps
// it while the console is open, across its pages, and a reload starts anew.
function AssistantPage() {
  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Assistant</h1>
        <p className="text-muted-foreground">
          WorkBot, with the same tools as the public chat. This conversation
          stays in the console while you move between its pages, and isn&apos;t
          saved, so a reload starts a new one.
        </p>
      </div>
      <div className="h-[32rem] rounded-xl border px-4">
        <Chat id="console-assistant" className="h-full" />
      </div>
    </>
  );
}

// Only for a viewer or above, signed in (src/lib/guard.tsx).
export default function GuardedAssistantPage() {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted-foreground">
          Checking who is signed in…
        </p>
      }
    >
      <Guarded role="viewer" path="/admin/assistant">
        <AssistantPage />
      </Guarded>
    </Suspense>
  );
}
