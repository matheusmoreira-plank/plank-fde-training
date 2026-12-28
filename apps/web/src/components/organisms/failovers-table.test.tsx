import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { FailoversTable } from "@/components/organisms/failovers-table";

test("shows each failover's call, models and reason", () => {
  const html = renderToStaticMarkup(
    <FailoversTable
      failovers={[
        {
          time: "2026-12-28T18:00:00.000Z",
          tenant: "3f1c2a9e-0000-4000-8000-000000000000",
          name: "chat",
          from: "claude-haiku-5-5",
          to: "claude-opus-5-5",
          error: "overloaded_error",
        },
      ]}
    />,
  );
  expect(html).toContain("visitor 3f1c2a9e");
  expect(html).toContain("claude-haiku-5-5 → claude-opus-5-5");
  expect(html).toContain("overloaded_error");
});

test("says there were none", () => {
  expect(renderToStaticMarkup(<FailoversTable failovers={[]} />)).toContain(
    "No failovers in the last 24 hours",
  );
});

test("says when the list was cut at its limit", () => {
  const html = renderToStaticMarkup(
    <FailoversTable
      failovers={[
        {
          time: "2026-12-28T18:00:00.000Z",
          tenant: "api",
          name: "intake",
          from: "claude-haiku-5-5",
          to: "claude-opus-5-5",
          error: "overloaded_error",
        },
      ]}
      more
    />,
  );
  expect(html).toContain("These are the latest 1; the day had more");
});
