import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { StatusCounts } from "@/components/organisms/status-counts";

test("shows one card per status with its count", () => {
  const html = renderToStaticMarkup(
    <StatusCounts counts={{ open: 3, in_progress: 1, done: 0 }} />,
  );

  expect(html.match(/data-slot="card"/g)).toHaveLength(3);
  expect(html).toMatch(/>Open<[\s\S]*?>3</);
  expect(html).toMatch(/>In progress<[\s\S]*?>1</);
  expect(html).toMatch(/>Done<[\s\S]*?>0</);
});
