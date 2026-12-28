import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { Sparkline, sparkPoints } from "@/components/molecules/sparkline";

test("places scores from 0 at the bottom to 1 at the top, oldest at the left", () => {
  expect(sparkPoints([0, 1])).toEqual([
    [2, 22],
    [94, 2],
  ]);
  // Out of range is held to the box; one point sits in the middle.
  expect(sparkPoints([1.5])).toEqual([[48, 2]]);
});

test("draws the line with its values in the label", () => {
  const html = renderToStaticMarkup(
    <Sparkline values={[0.9, 0.94, 1]} label="chat, smoke subset" />,
  );
  expect(html).toContain('aria-label="chat, smoke subset: 0.90, 0.94, 1.00"');
  expect(html).toContain("<polyline");
  expect(html).toMatch(/<circle cx="94" cy="2"/);
});

test("draws a lone run as a dot, with no line", () => {
  const html = renderToStaticMarkup(
    <Sparkline values={[0.8]} label="triage" />,
  );
  expect(html).not.toContain("<polyline");
  expect(html).toContain("<circle");
});
