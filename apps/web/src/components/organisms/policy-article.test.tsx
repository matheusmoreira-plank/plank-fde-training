import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { PolicyArticle } from "@/components/organisms/policy-article";

test("shows the owner and date above the title, then the Markdown body", () => {
  const html = renderToStaticMarkup(
    <PolicyArticle
      policy={{
        slug: "travel-booking",
        title: "Travel booking",
        owner: "people",
        updated: "2026-10-01",
        summary: "Who approves a work trip and how to book it.",
        body: "## Approval\n\nYour **manager** approves every trip.\n\n<script>alert(1)</script>",
      }}
    />,
  );

  expect(html).toContain(
    'People · updated <time dateTime="2026-10-01">1 Oct 2026</time>',
  );
  expect(html.indexOf("People · updated")).toBeLessThan(html.indexOf("<h1"));
  expect(html).toMatch(/<h1[^>]*>Travel booking<\/h1>/);
  expect(html).toContain('class="prose');
  expect(html).toContain("<h2>Approval</h2>");
  expect(html).toContain("<strong>manager</strong>");
  expect(html).not.toContain("<script");
});
