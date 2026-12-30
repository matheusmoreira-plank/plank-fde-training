"use client";

import type { UIMessage } from "ai";
import { cn } from "cn";
import { io } from "next/cache";
import Link from "next/link";
import { use, useCallback, useState, useSyncExternalStore } from "react";
import { ConversationList } from "@/components/molecules/conversation-list";
import { ConversationSelect } from "@/components/molecules/conversation-select";
import { Chat } from "@/components/organisms/chat";
import { ContinueOnPhone } from "@/components/organisms/continue-on-phone";
import {
  type Conversation,
  getConversations,
  getServerConversations,
  saveConversations,
  subscribe,
  upsert,
} from "@/lib/conversations";

// The chat with its conversations, kept in this browser: a list beside the
// chat on a wide screen, or a select above it on a phone, with New chat. A
// page opens on a new conversation; a saved one opens from the list.
export function Conversations({
  assistant,
  className,
}: {
  // The assistant's name, from the customer's file, which the page reads.
  assistant?: string;
  className?: string;
}) {
  // A new conversation's id is random, so the build mustn't bake one into
  // the page: io() holds this component back while the page prerenders, and
  // the id is made for each visit. Render it inside <Suspense>.
  use(io());
  const stored = useSyncExternalStore(
    subscribe,
    getConversations,
    getServerConversations,
  );
  // Conversations the browser couldn't store, because its storage is full
  // or off. They stay in memory for this visit, newer than any stored copy,
  // and a note says they aren't saved.
  const [unsaved, setUnsaved] = useState<Record<string, Conversation>>({});
  // A page opens on a new conversation, unless the newest one ends on a
  // question, as after a reload mid-reply: that one opens, so its reply
  // resumes, and stays open once the reply is saved. The choice is made
  // once, when the browser's conversations first arrive; once the visitor
  // chooses, their choice holds.
  const [fresh] = useState(() => crypto.randomUUID());
  const [chosen, setActiveId] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null | undefined>(undefined);
  if (opened === undefined && stored.length > 0) {
    const newest = stored[0];
    setOpened(newest.messages.at(-1)?.role === "user" ? newest.id : null);
  }
  const activeId = chosen ?? opened ?? fresh;

  const conversations = [
    ...Object.values(unsaved),
    ...stored.filter((conversation) => !(conversation.id in unsaved)),
  ];
  const active = conversations.find(
    (conversation) => conversation.id === activeId,
  );

  const startNew = () => setActiveId(crypto.randomUUID());
  // Reads the stored list when it saves, so a save in another tab isn't lost.
  const save = useCallback(
    (messages: UIMessage[]) => {
      const list = upsert(getConversations(), activeId, messages);
      const saved = saveConversations(list);
      setUnsaved((previous) => {
        if (saved && !(activeId in previous)) return previous;
        const next = { ...previous };
        delete next[activeId];
        if (!saved) next[activeId] = list[0];
        return next;
      });
    },
    [activeId],
  );
  const unsavedCount = Object.keys(unsaved).length;
  const unsavedNote =
    unsavedCount === 0
      ? undefined
      : unsavedCount === 1
        ? "1 conversation isn't saved, because this browser's storage is full or off. It stays here until you leave the page."
        : `${unsavedCount} conversations aren't saved, because this browser's storage is full or off. They stay here until you leave the page.`;

  const choice = {
    conversations,
    activeId,
    onSelect: setActiveId,
    onNew: startNew,
  };
  return (
    <div className={cn("flex min-h-0 gap-6", className)}>
      <aside className="hidden w-60 shrink-0 flex-col gap-4 border-r py-6 pr-4 md:flex">
        <ConversationList {...choice} />
        <div className="mt-auto grid gap-2">
          <ContinueOnPhone key={activeId} conversationId={activeId} />
          <MemoryLink className="px-2" />
        </div>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="grid gap-2 pt-4 md:hidden">
          <ConversationSelect {...choice} />
          <ContinueOnPhone key={activeId} conversationId={activeId} />
          <MemoryLink />
        </div>
        {unsavedNote && (
          <p role="status" className="pt-4 text-sm text-destructive">
            {unsavedNote}
          </p>
        )}
        {/* Keyed by the id, so switching remounts the chat, and one useChat
            never holds two conversations. */}
        <Chat
          assistant={assistant}
          key={activeId}
          id={activeId}
          initialMessages={active?.messages}
          onMessages={save}
          className="flex-1"
        />
      </div>
    </div>
  );
}

// Where the visitor sees what WorkBot keeps about them, and forgets it.
function MemoryLink({ className }: { className?: string }) {
  return (
    <Link
      href="/settings"
      className={cn(
        "text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline",
        className,
      )}
    >
      What WorkBot remembers
    </Link>
  );
}
