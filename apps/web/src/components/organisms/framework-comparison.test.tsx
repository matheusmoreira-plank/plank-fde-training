import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { FrameworkComparison } from "@/components/organisms/framework-comparison";

test("draws the doc's table cell by cell", () => {
  const html = renderToStaticMarkup(
    <FrameworkComparison
      table={{
        header: ["Framework", "Seconds a run", "Dollars"],
        rows: [
          ["LangGraph.js", "19", "0.0262"],
          ["Claude Agent SDK", "15", "0.0131"],
        ],
      }}
    />,
  );
  expect(html).toMatch(/>Framework<[\s\S]*?>Seconds a run<[\s\S]*?>Dollars</);
  expect(html).toMatch(/>LangGraph\.js<[\s\S]*?>19<[\s\S]*?>0\.0262</);
  expect(html).toContain(">Claude Agent SDK<");
});
