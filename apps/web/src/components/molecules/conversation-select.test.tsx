import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { ConversationSelect } from "@/components/molecules/conversation-select";

const noop = () => {};
const conversations = [{ id: "a", title: "What is 18% of 1,284.50?" }];

function options(html: string) {
  return [
    ...html.matchAll(/<option[^>]*value="([^"]+)"[^>]*>([^<]+)<\/option>/g),
  ].map(([, value, title]) => [value, title]);
}

test("puts a new chat first, without its id in the markup", () => {
  const html = renderToStaticMarkup(
    <ConversationSelect
      conversations={conversations}
      activeId="9b1f0c52-6d1e-4c3a-a8f7-2e5d4b6c7a81"
      onSelect={noop}
      onNew={noop}
    />,
  );

  expect(options(html)).toEqual([
    ["new", "New chat"],
    ["a", "What is 18% of 1,284.50?"],
  ]);
  expect(html).toContain('aria-label="Conversation"');
  expect(html).not.toContain("9b1f0c52");
});

test("selects a saved conversation that is open", () => {
  const html = renderToStaticMarkup(
    <ConversationSelect
      conversations={conversations}
      activeId="a"
      onSelect={noop}
      onNew={noop}
    />,
  );

  expect(options(html)).toEqual([["a", "What is 18% of 1,284.50?"]]);
  expect(html).toMatch(/<option[^>]*value="a"[^>]*selected=""/);
});
