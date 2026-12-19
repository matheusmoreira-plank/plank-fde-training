import type { Metadata } from "next";
import { Chat } from "@/components/organisms/chat";

export const metadata: Metadata = {
  title: "Assistant",
};

// The operations team's assistant: the chat from /chat, on the same route
// handler, in a panel of the console. Its own conversation id keeps its
// conversation apart from the public page's. It isn't stored: Next.js keeps
// it while the console is open, across its pages, and a reload starts anew.
export default function AssistantPage() {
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
