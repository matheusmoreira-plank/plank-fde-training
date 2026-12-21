import type { Metadata } from "next";
import { Suspense } from "react";
import { MemoryList } from "@/components/organisms/memory-list";
import { listMemories } from "@/lib/memory";
import { visitorId } from "@/lib/visitor";
import { forgetAllMemories, forgetMemory } from "./actions";

export const metadata: Metadata = {
  title: "What WorkBot remembers",
};

// The visitor's memories, which the chat learned (src/lib/memory.ts). The
// heading prerenders; the list reads the visitor cookie, so it renders at
// request time inside Suspense.
export default function SettingsPage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-6 py-16">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          What WorkBot remembers
        </h1>
        <p className="text-muted-foreground">
          After each reply in the chat, WorkBot keeps what lasts about you: how
          you like answers, the teams and systems you work with, and the cases
          you&apos;re on. Each new conversation starts with it. It belongs to
          this browser, so clearing its cookies starts over.
        </p>
      </div>
      <Suspense
        fallback={
          <p className="text-muted-foreground">Opening your memories…</p>
        }
      >
        <Memories />
      </Suspense>
    </main>
  );
}

async function Memories() {
  const visitor = await visitorId();
  const memories = visitor ? await listMemories(visitor) : [];
  return (
    <MemoryList
      memories={memories}
      forgetAction={forgetMemory}
      forgetAllAction={forgetAllMemories}
    />
  );
}
