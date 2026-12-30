"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { cn } from "cn";
import { useEffect, useRef } from "react";
import { Button } from "@/components/atoms/button";
import { ChatInput } from "@/components/molecules/chat-input";
import { ChatMessage } from "@/components/organisms/chat-message";
import { mergeConversation } from "@/lib/channel-model";

const transport = new DefaultChatTransport({ api: "/api/chat" });

// How near the bottom, in pixels, still counts as reading the latest text.
const BOTTOM_SLACK = 48;

export function isAtBottom(list: {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
}): boolean {
  return list.scrollHeight - list.scrollTop - list.clientHeight <= BOTTOM_SLACK;
}

// What went wrong, for the person. The route answers an error as JSON with
// an "error" field, which the transport passes on as the message's text.
export function describeError(error: Error): string {
  try {
    const body: unknown = JSON.parse(error.message);
    if (
      typeof body === "object" &&
      body !== null &&
      "error" in body &&
      typeof body.error === "string"
    ) {
      return body.error;
    }
  } catch {
    // Not JSON, so the message is already text.
  }
  return error.message || "Something went wrong.";
}

export type ChatProps = {
  // The assistant's name, from the customer's file, which the page reads.
  assistant?: string;
  // The conversation's id. A different id is a separate conversation.
  id?: string;
  // The conversation so far, such as one kept in the browser.
  initialMessages?: UIMessage[];
  // Called with the whole conversation once a reply settles (finished,
  // stopped or failed), or when the chat closes or the page is left
  // mid-reply, so a store saves once per reply, not once per token.
  onMessages?(messages: UIMessage[]): void;
  className?: string;
};

// WorkBot's chat: the conversation, streamed from /api/chat as the model
// writes it, and the message box. The list follows the stream while the
// reader is at the bottom, and stops following when they scroll up.
export function Chat({
  assistant = "WorkBot",
  id,
  initialMessages,
  onMessages,
  className,
}: ChatProps) {
  const {
    messages,
    sendMessage,
    setMessages,
    status,
    stop,
    error,
    regenerate,
  } = useChat({
    id,
    messages: initialMessages,
    transport,
    // A reply under way when the page loaded, as after a reload mid-reply,
    // is asked for and replayed (GET /api/chat/<id>/stream).
    resume: true,
    // Markdown is parsed again on every update, so updates come at most
    // every 50 ms rather than once per token.
    throttle: 50,
  });
  const list = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  // The server's copy holds the turns taken on another channel, such as
  // WhatsApp (src/lib/history.ts), so a conversation opens from it when it
  // has messages this browser lacks, and the store keeps it.
  const opened = useRef({ onMessages, setMessages, initialMessages });
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    fetch(`/api/conversations/${encodeURIComponent(id)}`, {
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : undefined))
      .then((body: { messages?: UIMessage[] } | undefined) => {
        const server = body?.messages;
        const {
          onMessages: save,
          setMessages: show,
          initialMessages: local,
        } = opened.current;
        const known = new Set((local ?? []).map((message) => message.id));
        if (!server || server.every((message) => known.has(message.id))) {
          return;
        }
        // Merged by id with what the browser holds now, so a turn whose save
        // hasn't landed, or a message sent while this loaded, stays.
        show((current) => {
          const merged = mergeConversation(server, current);
          save?.(merged);
          return merged;
        });
      })
      .catch(() => {
        // No server copy: the browser's own goes on.
      });
    return () => controller.abort();
  }, [id]);

  useEffect(() => {
    const element = list.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [messages, status]);

  const busy = status === "submitted" || status === "streaming";

  // The conversation since a request started and not saved yet, and the
  // latest onMessages, for the save when the chat closes mid-reply.
  const unsaved = useRef<{
    messages: UIMessage[] | null;
    onMessages?: ChatProps["onMessages"];
  }>({ messages: null });
  useEffect(() => {
    const state = unsaved.current;
    state.onMessages = onMessages;
    if (busy) {
      // The conversation is kept as soon as a message is sent, so a reload
      // mid-reply opens it again and resumes its reply.
      if (!state.messages) onMessages?.(messages);
      state.messages = messages;
    } else if (state.messages) {
      state.messages = null;
      onMessages?.(messages);
    }
  }, [busy, messages, onMessages]);
  useEffect(() => {
    const state = unsaved.current;
    const flush = () => {
      if (state.messages) state.onMessages?.(state.messages);
    };
    // A reload or a closed tab doesn't unmount the page, so pagehide saves
    // a reply that is still on its way too.
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);
  // The reply being written, if any: the last message while a request runs.
  const live = busy ? messages.at(-1)?.id : undefined;

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div
        ref={list}
        role="log"
        aria-label="Conversation"
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={(event) => {
          following.current = isAtBottom(event.currentTarget);
        }}
      >
        <div className="grid grid-cols-1 gap-6 py-6">
          {messages.length === 0 && (
            <div className="grid gap-2 py-12 text-center">
              <p className="text-lg font-medium">Ask {assistant}</p>
              <p className="text-sm text-muted-foreground">
                It can work out a calculation, read a web page and keep notes
                for you, and shows each step as it runs.
              </p>
            </div>
          )}
          {messages.map((message) => (
            <ChatMessage
              key={message.id}
              message={message}
              streaming={message.id === live}
            />
          ))}
          {status === "submitted" && (
            <span
              role="status"
              aria-label={`${assistant} is thinking`}
              className="size-2.5 animate-pulse rounded-full bg-muted-foreground"
            />
          )}
          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 px-3 py-2 text-sm"
            >
              {/* One sentence, the route's: a failed turn's says WorkBot
                  can't reach its model, and a refused one why. */}
              <p className="flex-1 text-destructive">{describeError(error)}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => regenerate()}
              >
                Try again
              </Button>
            </div>
          )}
        </div>
      </div>
      <div className="border-t py-4">
        <ChatInput
          assistant={assistant}
          busy={busy}
          onSend={(text) => {
            following.current = true;
            void sendMessage({ text });
          }}
          onStop={() => void stop()}
        />
      </div>
    </div>
  );
}
