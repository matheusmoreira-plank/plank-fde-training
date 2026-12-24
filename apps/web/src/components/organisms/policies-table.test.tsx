import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { PoliciesTable } from "@/components/organisms/policies-table";

test("says there are no policies yet, with no table, for an empty list", () => {
  const html = renderToStaticMarkup(<PoliciesTable policies={[]} />);

  expect(html).toContain("No policies yet");
  expect(html).not.toContain("<table");
});

test("links each policy to its page, with its owner and update date", () => {
  const html = renderToStaticMarkup(
    <PoliciesTable
      policies={[
        {
          slug: "travel-booking",
          title: "Travel booking",
          owner: "people",
          updated: "2026-10-01",
          summary: "Who approves a work trip and how to book it.",
        },
      ]}
    />,
  );

  expect(html).toMatch(
    /href="\/policies\/travel-booking"[^>]*>Travel booking</,
  );
  expect(html).toContain(">People<");
  expect(html).toContain('<time dateTime="2026-10-01">1 Oct 2026</time>');
});
