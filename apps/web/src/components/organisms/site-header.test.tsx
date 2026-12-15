import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { SiteHeader } from "@/components/organisms/site-header";

test("links home, to the requests and to the admin console", () => {
  const html = renderToStaticMarkup(<SiteHeader />);

  expect(html).toContain("WorkBot");
  expect(html).toContain('href="/"');
  expect(html).toContain('href="/requests"');
  expect(html).toContain('href="/admin"');
});
