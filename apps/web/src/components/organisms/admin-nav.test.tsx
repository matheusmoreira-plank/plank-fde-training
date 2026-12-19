import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { AdminNav } from "@/components/organisms/admin-nav";

vi.mock("next/navigation", () => ({ usePathname: () => "/admin/settings" }));

test("links to the overview, the assistant and settings, and marks the current page", () => {
  const html = renderToStaticMarkup(<AdminNav />);

  expect(html).toMatch(/href="\/admin"(?![^>]*aria-current)[^>]*>Overview</);
  expect(html).toMatch(
    /href="\/admin\/assistant"(?![^>]*aria-current)[^>]*>Assistant</,
  );
  expect(html.indexOf(">Overview<")).toBeLessThan(html.indexOf(">Assistant<"));
  expect(html.indexOf(">Assistant<")).toBeLessThan(html.indexOf(">Settings<"));
  expect(html).toMatch(
    /(?=[^>]*href="\/admin\/settings")(?=[^>]*aria-current="page")[^>]*>Settings</,
  );
});
