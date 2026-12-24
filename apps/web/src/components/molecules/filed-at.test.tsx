import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { FiledAt } from "@/components/molecules/filed-at";

describe("FiledAt", () => {
  test("shows a timestamp in UTC, with the machine-readable value", () => {
    const html = renderToStaticMarkup(
      <FiledAt createdAt="2026-12-22T19:30:00.000Z" />,
    );
    expect(html).toContain('dateTime="2026-12-22T19:30:00.000Z"');
    expect(html).toContain("22 Dec 2026, 19:30");
  });

  test("shows an invalid timestamp as its raw text without throwing", () => {
    expect(() =>
      renderToStaticMarkup(<FiledAt createdAt="later" />),
    ).not.toThrow();
    expect(renderToStaticMarkup(<FiledAt createdAt="later" />)).toContain(
      ">later</time>",
    );
  });
});
