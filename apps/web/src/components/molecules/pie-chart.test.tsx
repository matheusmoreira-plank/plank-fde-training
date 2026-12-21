import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { PieChart, pieSlices } from "@/components/molecules/pie-chart";

describe("pieSlices", () => {
  test("gives each slice its share and where it starts, with negatives as 0", () => {
    expect(
      pieSlices([
        { label: "Open", value: 1 },
        { label: "Done", value: 3 },
        { label: "Broken", value: -2 },
      ]),
    ).toEqual([
      { percent: 25, start: 0 },
      { percent: 75, start: 25 },
      { percent: 0, start: 100 },
    ]);
  });
});

describe("PieChart", () => {
  test("lists each part's value and share", () => {
    const html = renderToStaticMarkup(
      <PieChart
        title="By status"
        slices={[
          { label: "Open", value: 2 },
          { label: "Done", value: 6 },
        ]}
      />,
    );

    expect(html).toContain('stroke-dasharray="25 75"');
    expect(html.replace(/<[^>]+>/g, " ")).toMatch(
      /Open\s+2 \(25%\).*Done\s+6 \(75%\)/,
    );
  });

  test("says when every part is 0", () => {
    const html = renderToStaticMarkup(
      <PieChart slices={[{ label: "Open", value: 0 }]} />,
    );

    expect(html).toContain("Nothing to show.");
    expect(html).not.toContain("<svg");
  });
});
