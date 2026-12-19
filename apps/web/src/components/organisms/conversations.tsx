"use client";

import type { UIMessage } from "ai";
import { cn } from "cn";
import { io } from "next/cache";
import { use, useCallback, useState, useSyncExternalStore } from "react";
import { ConversationList } from "@/components/molecules/conversation-list";
import { ConversationSelect } from "@/components/molecules/conversation-select";
import { Chat } from "@/components/organisms/chat";
import {
  getConversations,
  getServerConversations,
  saveConversations,
  subscribe,
  upsert,
} from "@/lib/conversations";

// The chat with its conversations, kept in this browser: a list beside the
// chat on a wide screen, or a select above it on a phone, with New chat. A
// page opens on a new conversation; a saved one opens from the list.
export function Conversations({ className }: { className?: string }) {
  // A new conversation's id is random, so the build mustn't bake one into
  // the page: io() holds this component back while the page prerenders, and
  // the id is made for each visit. Render it inside <Suspense>.
  use(io());
  const conversations = useSyncExternalStore(
    subscribe,
    getConversations,
    getServerConversations,
  );
  const [activeId, setActiveId] = useState(() => crypto.randomUUID());
  const active = conversations.find(
    (conversation) => conversation.id === activeId,
  );

  const startNew = () => setActiveId(crypto.randomUUID());
  // Reads the stored list when it saves, so a save in another tab isn't lost.
  const save = useCallback(
    (messages: UIMessage[]) =>
      saveConversations(upsert(getConversations(), activeId, messages)),
    [activeId],
  );

  const choice = {
    conversations,
    activeId,
    onSelect: setActiveId,
    onNew: startNew,
  };
  return (
    <div className={cn("flex min-h-0 gap-6", className)}>
      <aside className="hidden w-60 shrink-0 border-r py-6 pr-4 md:flex">
        <ConversationList {...choice} />
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="pt-4 md:hidden">
          <ConversationSelect {...choice} />
        </div>
        {/* Keyed by the id, so switching remounts the chat, and one useChat
            never holds two conversations. */}
        <Chat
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
