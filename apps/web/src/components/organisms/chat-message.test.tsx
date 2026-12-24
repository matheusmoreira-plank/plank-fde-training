import type { UIMessage } from "ai";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { ChatMessage } from "@/components/organisms/chat-message";

test("shows a person's message as a bubble of plain text", () => {
  const html = renderToStaticMarkup(
    <ChatMessage
      message={{
        id: "m1",
        role: "user",
        parts: [{ type: "text", text: "What is **1234 * 5678**?" }],
      }}
    />,
  );

  expect(html).toContain("rounded-2xl bg-primary");
  expect(html).toContain("What is **1234 * 5678**?");
  expect(html).not.toContain("<strong>");
});

test("a person's message starts with who is speaking, for a screen reader", () => {
  const html = renderToStaticMarkup(
    <ChatMessage
      message={{
        id: "m1",
        role: "user",
        parts: [{ type: "text", text: "Hello" }],
      }}
    />,
  );

  expect(html).toMatch(/class="sr-only"[^>]*>You/);
});

test("shows a reply's parts in order: tool calls as panels, text as Markdown", () => {
  const message: UIMessage = {
    id: "m2",
    role: "assistant",
    parts: [
      { type: "step-start" },
      {
        type: "tool-calculator",
        toolCallId: "call-1",
        state: "output-available",
        input: { expression: "1234 * 5678" },
        output: "7006652",
      },
      { type: "step-start" },
      {
        type: "text",
        text: "It's **7,006,652**.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n```ts\nconst x = 1;\n```",
      },
    ],
  };

  const html = renderToStaticMarkup(<ChatMessage message={message} />);

  expect(html.indexOf("Calculated 1234 * 5678 = 7006652")).toBeLessThan(
    html.indexOf("<strong>7,006,652</strong>"),
  );
  expect(html).toContain("<table>");
  expect(html).toContain('<code class="hljs language-ts">');
  expect(html).toContain('aria-label="Copy code"');
  expect(html).toMatch(/class="sr-only"[^>]*>WorkBot:/);
});

test("a call without a result runs while the reply streams, and is interrupted after", () => {
  const message: UIMessage = {
    id: "m3",
    role: "assistant",
    parts: [
      {
        type: "tool-calculator",
        toolCallId: "call-1",
        state: "input-available",
        input: { expression: "2 + 2" },
      },
    ],
  };

  expect(
    renderToStaticMarkup(<ChatMessage message={message} streaming />),
  ).toContain("Calculating 2 + 2…");
  expect(renderToStaticMarkup(<ChatMessage message={message} />)).toContain(
    "calculator didn&#x27;t finish",
  );
});
