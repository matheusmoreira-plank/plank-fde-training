import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { SiteHeader } from "@/components/organisms/site-header";

test("links home, to the chat, the requests, the policies and the admin console", () => {
  const html = renderToStaticMarkup(<SiteHeader />);

  expect(html).toContain("WorkBot");
  expect(html).toContain('href="/"');
  expect(html).toContain('href="/chat"');
  expect(html.indexOf('href="/chat"')).toBeLessThan(
    html.indexOf('href="/requests"'),
  );
  expect(html).toContain('href="/requests"');
  expect(html).toContain('href="/policies"');
  expect(html).toContain('href="/admin"');
  expect(html.indexOf('href="/requests"')).toBeLessThan(
    html.indexOf('href="/policies"'),
  );
  expect(html.indexOf('href="/policies"')).toBeLessThan(
    html.indexOf('href="/admin"'),
  );
});
