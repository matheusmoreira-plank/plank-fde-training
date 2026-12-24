import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { PromptVersionForm } from "@/components/organisms/prompt-version-form";

test("starts the next version from the latest one's text", () => {
  const html = renderToStaticMarkup(
    <PromptVersionForm action={async () => ({})} latest="You are WorkBot." />,
  );

  expect(html).toMatch(
    /<textarea[^>]*name="text"[^>]*>You are WorkBot\.<\/textarea>/,
  );
  expect(html).toMatch(/<input(?=[^>]*name="note")(?=[^>]*required)/);
  expect(html).toContain("Add the version");
});
