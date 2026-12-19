import type { Metadata } from "next";
import { Chat } from "@/components/organisms/chat";

export const metadata: Metadata = {
  title: "Chat",
};

// The chat fills the window under the header, so the message box stays in
// view and only the conversation scrolls. It reads no request data, so the
// page prerenders, and the conversation starts in the browser.
export default function ChatPage() {
  return (
    <main className="mx-auto flex h-[calc(100dvh-3.5rem-1px)] w-full max-w-3xl flex-col px-6">
      <h1 className="sr-only">Chat with WorkBot</h1>
      <Chat className="flex-1" />
    </main>
  );
}
