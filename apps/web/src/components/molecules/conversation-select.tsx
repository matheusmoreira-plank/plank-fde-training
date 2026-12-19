"use client";

import { Plus } from "lucide-react";
import { Button } from "@/components/atoms/button";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/atoms/native-select";
import type { ConversationListProps } from "@/components/molecules/conversation-list";

// The same choice on a phone: a select of the conversations and a button
// for a new one. A new chat that isn't saved yet is the select's first
// option.
export function ConversationSelect({
  conversations,
  activeId,
  onSelect,
  onNew,
}: ConversationListProps) {
  const saved = conversations.some(
    (conversation) => conversation.id === activeId,
  );
  return (
    <div className="flex gap-2">
      <NativeSelect
        aria-label="Conversation"
        className="min-w-0 flex-1"
        value={activeId}
        onChange={(event) => onSelect(event.target.value)}
      >
        {!saved && (
          <NativeSelectOption value={activeId}>New chat</NativeSelectOption>
        )}
        {conversations.map((conversation) => (
          <NativeSelectOption key={conversation.id} value={conversation.id}>
            {conversation.title}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <Button type="button" variant="outline" onClick={onNew}>
        <Plus />
        New chat
      </Button>
    </div>
  );
}
