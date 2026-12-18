import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { RequestsTable } from "@/components/organisms/requests-table";
import type { WorkRequest } from "@/lib/request-model";

const request = (overrides: Partial<WorkRequest>): WorkRequest => ({
  id: "6c1f2e4a-1b2c-4d3e-8f90-123456789abc",
  title: "Laptop for the new hire",
  details: "",
  team: "it",
  priority: "high",
  status: "open",
  createdAt: "2026-12-15T21:20:00.000Z",
  ...overrides,
});

describe("RequestsTable", () => {
  test("shows each request in the order given, with badges", () => {
    const html = renderToStaticMarkup(
      <RequestsTable
        requests={[
          request({ title: "Newest", priority: "urgent" }),
          request({
            id: "7d2f3e4a-1b2c-4d3e-8f90-123456789abc",
            title: "Older",
            team: "finance",
            status: "done",
          }),
        ]}
      />,
    );

    expect(html.indexOf("Newest")).toBeLessThan(html.indexOf("Older"));
    expect(html).toContain("Finance");
    expect(html).toMatch(/data-slot="badge"[^>]*>Urgent</);
    expect(html).toMatch(/data-slot="badge"[^>]*>Done</);
    expect(html).toContain('dateTime="2026-12-15T21:20:00.000Z"');
  });

  test("links each title to its detail page", () => {
    const html = renderToStaticMarkup(
      <RequestsTable
        requests={[
          request({ title: "Newest" }),
          request({
            id: "7d2f3e4a-1b2c-4d3e-8f90-123456789abc",
            title: "Older",
          }),
        ]}
      />,
    );

    expect(html).toMatch(
      /<a [^>]*href="\/requests\/6c1f2e4a-1b2c-4d3e-8f90-123456789abc"[^>]*>Newest<\/a>/,
    );
    expect(html).toMatch(
      /<a [^>]*href="\/requests\/7d2f3e4a-1b2c-4d3e-8f90-123456789abc"[^>]*>Older<\/a>/,
    );
  });

  test("shows an empty state that links to the form", () => {
    const html = renderToStaticMarkup(<RequestsTable requests={[]} />);

    expect(html).toContain("No requests yet");
    expect(html).toContain('href="/requests/new"');
    expect(html).not.toContain("<table");
  });

  test("says no request matches when filters hid them all", () => {
    const html = renderToStaticMarkup(<RequestsTable requests={[]} filtered />);

    expect(html).toContain("No requests match these filters");
    expect(html).toMatch(/href="\/requests"[^>]*>Clear filters</);
    expect(html).not.toContain("No requests yet");
  });
});

test("can leave the filed time out", () => {
  const html = renderToStaticMarkup(
    <RequestsTable requests={[request({})]} showFiledAt={false} />,
  );

  expect(html).not.toContain("Filed (UTC)");
  expect(html).not.toContain("<time");
});
