import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { Markdown } from "@/components/molecules/markdown";

describe("Markdown", () => {
  test("renders a # heading as an h2, below the page's h1", () => {
    const html = renderToStaticMarkup(<Markdown>{"# Findings"}</Markdown>);
    expect(html).not.toContain("<h1");
    expect(html).toContain("<h2>Findings</h2>");
  });

  test("keeps a ## heading an h2", () => {
    const html = renderToStaticMarkup(<Markdown>{"## Approval"}</Markdown>);
    expect(html).toContain("<h2>Approval</h2>");
  });

  test("escapes raw script markup as text", () => {
    const html = renderToStaticMarkup(
      <Markdown>{"<script>alert(1)</script>"}</Markdown>,
    );
    expect(html).not.toContain("<script");
  });
});
