import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { RequestsFilters } from "@/components/organisms/requests-filters";
import type { RequestFilters } from "@/lib/request-model";

// The <a> tag of the link with this label.
const link = (html: string, label: string) =>
  html.match(new RegExp(`<a [^>]*>${label}</a>`))?.[0];

const render = (filters: RequestFilters) =>
  renderToStaticMarkup(<RequestsFilters filters={filters} />);

test("links to every team and status, with All active when nothing is set", () => {
  const html = render({});

  expect(link(html, "All teams")).toContain('href="/requests"');
  expect(link(html, "All teams")).toContain('aria-current="page"');
  expect(link(html, "All statuses")).toContain('aria-current="page"');
  expect(link(html, "Finance")).toContain('href="/requests?team=finance"');
  expect(link(html, "In progress")).toContain(
    'href="/requests?status=in_progress"',
  );
  expect(link(html, "Finance")).not.toContain("aria-current");
});

test("each link keeps the other filter", () => {
  const html = render({ team: "it", status: "done" });

  expect(link(html, "All teams")).toContain('href="/requests?status=done"');
  expect(link(html, "Finance")).toContain(
    'href="/requests?team=finance&amp;status=done"',
  );
  expect(link(html, "All statuses")).toContain('href="/requests?team=it"');
  expect(link(html, "Open")).toContain(
    'href="/requests?team=it&amp;status=open"',
  );
});

test("marks the active team and status, and only those", () => {
  const html = render({ team: "it", status: "done" });

  expect(link(html, "IT")).toContain('aria-current="page"');
  expect(link(html, "Done")).toContain('aria-current="page"');
  expect(html.match(/aria-current="page"/g)).toHaveLength(2);
  expect(link(html, "IT")).toContain("bg-secondary");
  expect(link(html, "All teams")).not.toContain("bg-secondary");
});
