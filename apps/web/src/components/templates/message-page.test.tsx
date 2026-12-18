import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { MessagePage } from "@/components/templates/message-page";

test("shows the label, the heading, the text and the actions in order", () => {
  const html = renderToStaticMarkup(
    <MessagePage
      label="404"
      title="Page not found"
      actions={<button type="button">Try again</button>}
    >
      There is no page here.
    </MessagePage>,
  );

  expect(html).toMatch(
    /<main[^>]*>.*>404<.*<h1[^>]*>Page not found<\/h1>.*>There is no page here\.<.*<button type="button">Try again<\/button>/,
  );
});
