import { getToolName, isToolUIPart, type UIMessage } from "ai";
import { Markdown } from "@/components/molecules/markdown";
import { ToolCall } from "@/components/molecules/tool-call";
import { CHANNEL_LABELS, channelOf } from "@/lib/channel-model";

// One message of a chat. A person's message is a bubble of plain text. A
// reply is its parts in order: text as Markdown, and each tool call as a
// panel that follows the call's state. A reply that isn't streaming any more
// shows a call left without a result as interrupted, not running.
export function ChatMessage({
  message,
  streaming = false,
}: {
  message: UIMessage;
  streaming?: boolean;
}) {
  // A message that came by another channel says which.
  const channel = channelOf(message);
  const via =
    channel === "web" ? null : (
      <p className="text-xs text-muted-foreground">
        On {CHANNEL_LABELS[channel]}
      </p>
    );
  if (message.role === "user") {
    const text = message.parts
      .map((part) => (part.type === "text" ? part.text : ""))
      .join("");
    return (
      <div className="flex flex-col items-end gap-1">
        {via}
        <p className="max-w-[85%] rounded-2xl bg-primary px-4 py-2 whitespace-pre-wrap text-primary-foreground">
          <span className="sr-only">You: </span>
          {text}
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-3">
      {via}
      <span className="sr-only">WorkBot: </span>
      {message.parts.map((part, index) => {
        if (part.type === "text") {
          return (
            <Markdown key={index} className="max-w-none">
              {part.text}
            </Markdown>
          );
        }
        if (isToolUIPart(part)) {
          return (
            <ToolCall
              key={part.toolCallId}
              name={getToolName(part)}
              state={part.state}
              input={part.input}
              output={
                part.state === "output-available" ? part.output : undefined
              }
              errorText={
                part.state === "output-error" ? part.errorText : undefined
              }
              interrupted={!streaming}
            />
          );
        }
        return null;
      })}
    </div>
  );
}
