import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { AdminNav } from "@/components/organisms/admin-nav";

vi.mock("next/navigation", () => ({ usePathname: () => "/admin/settings" }));

test("links to the overview, the inbox, the traces, the evals, the tickets, the prompts, the assistant and settings, and marks the current page", () => {
  const html = renderToStaticMarkup(<AdminNav role="admin" />);

  expect(html).toMatch(/href="\/admin"(?![^>]*aria-current)[^>]*>Overview</);
  expect(html).toMatch(
    /href="\/admin\/assistant"(?![^>]*aria-current)[^>]*>Assistant</,
  );
  expect(html).toMatch(
    /href="\/admin\/inbox"(?![^>]*aria-current)[^>]*>Inbox</,
  );
  expect(html.indexOf(">Overview<")).toBeLessThan(html.indexOf(">Inbox<"));
  expect(html).toMatch(
    /href="\/admin\/traces"(?![^>]*aria-current)[^>]*>Traces</,
  );
  expect(html.indexOf(">Inbox<")).toBeLessThan(html.indexOf(">Traces<"));
  expect(html).toMatch(
    /href="\/admin\/prompts"(?![^>]*aria-current)[^>]*>Prompts</,
  );
  expect(html.indexOf(">Traces<")).toBeLessThan(html.indexOf(">Evals<"));
  expect(html).toMatch(
    /href="\/admin\/tickets"(?![^>]*aria-current)[^>]*>Tickets</,
  );
  expect(html.indexOf(">Evals<")).toBeLessThan(html.indexOf(">Tickets<"));
  expect(html.indexOf(">Tickets<")).toBeLessThan(html.indexOf(">Prompts<"));
  expect(html.indexOf(">Prompts<")).toBeLessThan(html.indexOf(">Assistant<"));
  expect(html.indexOf(">Assistant<")).toBeLessThan(html.indexOf(">Settings<"));
  expect(html).toMatch(
    /(?=[^>]*href="\/admin\/settings")(?=[^>]*aria-current="page")[^>]*>Settings</,
  );
});

test("wraps its links on a narrow screen", () => {
  expect(renderToStaticMarkup(<AdminNav role="admin" />)).toMatch(
    /<nav[^>]*flex-wrap/,
  );
});

test("offers a viewer no admin's page", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const html = renderToStaticMarkup(<AdminNav role="viewer" />);

  expect(html).toContain('href="/admin/inbox"');
  expect(html).not.toContain('href="/admin/users"');
  expect(html).not.toContain('href="/admin/prompts"');
});
