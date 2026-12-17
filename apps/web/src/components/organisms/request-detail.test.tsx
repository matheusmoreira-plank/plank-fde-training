import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { RequestDetail } from "@/components/organisms/request-detail";
import type { WorkRequest } from "@/lib/request-model";

const request = (overrides: Partial<WorkRequest>): WorkRequest => ({
  id: "6c1f2e4a-1b2c-4d3e-8f90-123456789abc",
  title: "Laptop for the new hire",
  details: "Starts Monday.\nNeeds a 16-inch screen.",
  team: "it",
  priority: "urgent",
  status: "in_progress",
  createdAt: "2026-12-15T21:20:00.000Z",
  ...overrides,
});

test("shows the title, the team, priority and status badges, and the details", () => {
  const html = renderToStaticMarkup(<RequestDetail request={request({})} />);

  expect(html).toMatch(/<h1[^>]*>Laptop for the new hire<\/h1>/);
  expect(html).toMatch(/data-slot="badge"[^>]*>IT</);
  expect(html).toMatch(/data-slot="badge"[^>]*>Urgent</);
  expect(html).toMatch(/data-slot="badge"[^>]*>In progress</);
  expect(html).toContain("Starts Monday.\nNeeds a 16-inch screen.");
  expect(html).toContain("whitespace-pre-line");
});

test("shows when it was filed, in UTC", () => {
  const html = renderToStaticMarkup(<RequestDetail request={request({})} />);

  expect(html).toMatch(
    /Filed <time dateTime="2026-12-15T21:20:00.000Z">15 Dec 2026, 21:20<\/time> UTC/,
  );
});

test("says so when the request has no details", () => {
  const html = renderToStaticMarkup(
    <RequestDetail request={request({ details: "" })} />,
  );

  expect(html).toContain("No details given.");
});
