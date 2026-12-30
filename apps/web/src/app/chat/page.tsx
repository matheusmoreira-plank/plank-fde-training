import type { Metadata } from "next";
import { Suspense } from "react";
import { Conversations } from "@/components/organisms/conversations";
import { customer } from "@/lib/customer";

export const metadata: Metadata = {
  title: "Chat",
};

// The chat fills the window under the header, so the message box stays in
// view and only the conversation scrolls. The page prerenders with the
// fallback; the conversations, kept in the browser, and a new conversation's
// id arrive in the browser.
export default function ChatPage() {
  return (
    <main className="mx-auto flex h-[calc(100dvh-3.5rem-1px)] w-full max-w-5xl flex-col px-6">
      <h1 className="sr-only">Chat with {customer.assistant}</h1>
      <Suspense
        fallback={
          <p className="py-6 text-sm text-muted-foreground">
            Opening your conversations…
          </p>
        }
      >
        <Conversations assistant={customer.assistant} className="flex-1" />
      </Suspense>
    </main>
  );
}
