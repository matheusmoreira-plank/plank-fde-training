import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { ChatInput, isSendKey } from "@/components/molecules/chat-input";

const noop = () => {};

function key(
  key: string,
  shiftKey = false,
  isComposing = false,
  keyCode = key === "Enter" ? 13 : 65,
) {
  return { key, keyCode, shiftKey, nativeEvent: { isComposing } };
}

describe("isSendKey", () => {
  test("Enter sends, Shift+Enter and other keys don't", () => {
    expect(isSendKey(key("Enter"))).toBe(true);
    expect(isSendKey(key("Enter", true))).toBe(false);
    expect(isSendKey(key("a"))).toBe(false);
  });

  test("an Enter that ends an IME composition doesn't send", () => {
    expect(isSendKey(key("Enter", false, true))).toBe(false);
  });

  test("neither does Safari's, which comes after the composition ends", () => {
    expect(isSendKey(key("Enter", false, false, 229))).toBe(false);
  });
});

describe("ChatInput", () => {
  test("offers Send, disabled while the box is empty", () => {
    const html = renderToStaticMarkup(
      <ChatInput busy={false} onSend={noop} onStop={noop} />,
    );

    expect(html).toContain('aria-label="Message WorkBot"');
    expect(html).toMatch(
      /<button[^>]*type="submit" aria-label="Send" disabled=""/,
    );
    expect(html).not.toContain("Stop");
  });

  test("offers Stop while a reply is on its way", () => {
    const html = renderToStaticMarkup(
      <ChatInput busy onSend={noop} onStop={noop} />,
    );

    expect(html).toMatch(/<button[^>]*type="button">.*Stop<\/button>/);
    expect(html).not.toContain('aria-label="Send"');
  });
});
