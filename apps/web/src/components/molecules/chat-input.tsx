"use client";

import { ArrowUp, Square } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/atoms/button";
import { Textarea } from "@/components/atoms/textarea";

// Whether a key press in the message box sends the message: Enter does,
// Shift+Enter adds a line, and an Enter that confirms an IME candidate, such
// as a Japanese word, does neither. Safari can send that Enter after the
// composition has ended, but always with keyCode 229.
export function isSendKey(event: {
  key: string;
  keyCode: number;
  shiftKey: boolean;
  nativeEvent: { isComposing: boolean };
}): boolean {
  return (
    event.key === "Enter" &&
    !event.shiftKey &&
    !event.nativeEvent.isComposing &&
    event.keyCode !== 229
  );
}

// The message box under a chat. It grows with its text, up to a few lines,
// and while a reply is on its way, its button stops the reply instead.
export function ChatInput({
  assistant = "WorkBot",
  busy,
  onSend,
  onStop,
}: {
  // The assistant's name, from the customer's file.
  assistant?: string;
  busy: boolean;
  onSend(text: string): void;
  onStop(): void;
}) {
  const [text, setText] = useState("");

  function send() {
    const message = text.trim();
    if (!message || busy) return;
    onSend(message);
    setText("");
  }

  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <Textarea
        aria-label={`Message ${assistant}`}
        placeholder={`Ask ${assistant} anything. Shift+Enter adds a line.`}
        rows={1}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (!isSendKey(event)) return;
          event.preventDefault();
          send();
        }}
        className="max-h-48 min-h-10 resize-none"
      />
      {busy ? (
        <Button type="button" variant="outline" size="lg" onClick={onStop}>
          <Square />
          Stop
        </Button>
      ) : (
        <Button
          type="submit"
          size="icon-lg"
          aria-label="Send"
          disabled={!text.trim()}
        >
          <ArrowUp />
        </Button>
      )}
    </form>
  );
}
