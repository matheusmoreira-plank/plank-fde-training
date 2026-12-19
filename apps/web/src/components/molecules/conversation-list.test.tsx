import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { ConversationList } from "@/components/molecules/conversation-list";

const noop = () => {};
const conversations = [
  { id: "b", title: "Remember the Lisbon monitors" },
  { id: "a", title: "What is 18% of 1,284.50?" },
];

test("lists the conversations in order and marks the open one", () => {
  const html = renderToStaticMarkup(
    <ConversationList
      conversations={conversations}
      activeId="a"
      onSelect={noop}
      onNew={noop}
    />,
  );

  expect(html).toContain('aria-label="Conversations"');
  expect(html).toContain("New chat");
  const items = [
    ...html.matchAll(
      /<button type="button"( aria-current="true")?[^>]*>([^<]+)<\/button>/g,
    ),
  ].map(([, current, title]) => [title, Boolean(current)]);
  expect(items).toEqual([
    ["Remember the Lisbon monitors", false],
    ["What is 18% of 1,284.50?", true],
  ]);
});

test("says where conversations will show before there are any", () => {
  const html = renderToStaticMarkup(
    <ConversationList
      conversations={[]}
      activeId="new"
      onSelect={noop}
      onNew={noop}
    />,
  );

  expect(html).toContain("Your conversations will show here.");
  expect(html).not.toContain("<ul");
});
