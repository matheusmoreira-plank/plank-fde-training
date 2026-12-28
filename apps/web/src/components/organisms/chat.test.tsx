import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { Chat, describeError, isAtBottom } from "@/components/organisms/chat";

describe("isAtBottom", () => {
  test("counts the last 48 pixels as the bottom", () => {
    const list = { scrollHeight: 1000, clientHeight: 400 };
    expect(isAtBottom({ ...list, scrollTop: 600 })).toBe(true);
    expect(isAtBottom({ ...list, scrollTop: 552 })).toBe(true);
    expect(isAtBottom({ ...list, scrollTop: 551 })).toBe(false);
  });
});

describe("describeError", () => {
  test("reads the route's JSON error", () => {
    expect(
      describeError(
        new Error(
          '{"error":"The chat runs on Anthropic, and ANTHROPIC_API_KEY isn\'t set.","errors":{}}',
        ),
      ),
    ).toBe("The chat runs on Anthropic, and ANTHROPIC_API_KEY isn't set.");
  });

  test("keeps a message that isn't JSON", () => {
    expect(
      describeError(
        new Error(
          "WorkBot cannot reach its model right now. Try again in a minute.",
        ),
      ),
    ).toBe("WorkBot cannot reach its model right now. Try again in a minute.");
    expect(describeError(new Error(""))).toBe("Something went wrong.");
  });
});

test("Chat starts empty, with the message box", () => {
  const html = renderToStaticMarkup(<Chat id="conversation-1" />);

  expect(html).toContain('role="log"');
  expect(html).toContain("Ask WorkBot");
  expect(html).toContain('aria-label="Message WorkBot"');
});
