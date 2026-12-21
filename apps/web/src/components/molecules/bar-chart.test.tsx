import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { BarChart } from "@/components/molecules/bar-chart";

describe("BarChart", () => {
  test("measures each bar against the largest, with its label and value as text", () => {
    const html = renderToStaticMarkup(
      <BarChart
        title="By team"
        unit="requests"
        bars={[
          { label: "IT", value: 4 },
          { label: "Finance", value: 1 },
          { label: "People", value: 0 },
        ]}
      />,
    );

    expect(html).toContain("By team");
    expect(html).toContain(" · requests");
    expect(html).toContain("width:100%");
    expect(html).toContain("width:25%");
    expect(html).toContain("width:0%");
    expect(html.replace(/<[^>]+>/g, " ")).toMatch(/IT\s+4\s+Finance\s+1/);
  });

  test("shows no unit without a title, and says when there's nothing to show", () => {
    const html = renderToStaticMarkup(<BarChart unit="requests" bars={[]} />);

    expect(html).not.toContain("requests");
    expect(html).toContain("Nothing to show.");
  });
});
