import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { LineChart, linePoints } from "@/components/molecules/line-chart";

describe("linePoints", () => {
  test("spreads the points left to right, from 0 at the bottom to the largest at the top", () => {
    expect(
      linePoints([
        { label: "Mon", value: 0 },
        { label: "Tue", value: 5 },
        { label: "Wed", value: 10 },
      ]),
    ).toEqual([
      [8, 112],
      [160, 60],
      [312, 8],
    ]);
  });

  test("centers a single point", () => {
    expect(linePoints([{ label: "Mon", value: 3 }])).toEqual([[160, 8]]);
  });
});

describe("LineChart", () => {
  test("lists each point's label and value under the line", () => {
    const html = renderToStaticMarkup(
      <LineChart
        title="Filed per day"
        points={[
          { label: "Mon", value: 2 },
          { label: "Tue", value: 1200 },
        ]}
      />,
    );

    expect(html).toContain("<polyline");
    expect(html.replace(/<[^>]+>/g, " ")).toMatch(/Mon\s+2\s+Tue\s+1,200/);
  });
});
