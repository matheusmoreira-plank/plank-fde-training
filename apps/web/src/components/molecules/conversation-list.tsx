"use client";

import { Plus } from "lucide-react";
import { Button } from "@/components/atoms/button";

export type ConversationListProps = {
  conversations: readonly { id: string; title: string }[];
  activeId: string;
  onSelect(id: string): void;
  onNew(): void;
};

// The saved conversations, the latest first, as a sidebar beside the chat on
// a wide screen.
export function ConversationList({
  conversations,
  activeId,
  onSelect,
  onNew,
}: ConversationListProps) {
  return (
    <nav
      aria-label="Conversations"
      className="flex min-h-0 w-full min-w-0 flex-col gap-3"
    >
      <Button type="button" variant="outline" onClick={onNew}>
        <Plus />
        New chat
      </Button>
      {conversations.length === 0 ? (
        <p className="px-2 text-sm text-muted-foreground">
          Your conversations will show here.
        </p>
      ) : (
        <ul className="grid min-h-0 grid-cols-1 gap-1 overflow-y-auto">
          {conversations.map((conversation) => (
            <li key={conversation.id}>
              <button
                type="button"
                aria-current={conversation.id === activeId ? "true" : undefined}
                className="w-full truncate rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-muted hover:text-foreground aria-[current]:bg-muted aria-[current]:font-medium aria-[current]:text-foreground"
                onClick={() => onSelect(conversation.id)}
              >
                {conversation.title}
              </button>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
