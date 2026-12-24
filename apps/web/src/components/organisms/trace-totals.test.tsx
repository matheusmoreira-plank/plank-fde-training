import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { TraceTotals } from "@/components/organisms/trace-totals";

test("shows the calls, failures with their rate, spend, cached tokens and latency", () => {
  const html = renderToStaticMarkup(
    <TraceTotals
      totals={{
        calls: 40,
        errors: 2,
        dollars: 0.0123,
        cached: 14_800,
        p50: 820,
        p95: 4_310,
      }}
    />,
  );

  expect(html.match(/data-slot="card"/g)).toHaveLength(6);
  expect(html).toMatch(/>Calls<[\s\S]*?>40</);
  expect(html).toMatch(/>Failed<[\s\S]*?>2 \(5\.0%\)</);
  expect(html).toMatch(/>Spend<[\s\S]*?>\$0\.01</);
  expect(html).toMatch(/>Cached tokens<[\s\S]*?>14,800</);
  expect(html).toMatch(/>p50 latency<[\s\S]*?>820 ms</);
  expect(html).toMatch(/>p95 latency<[\s\S]*?>4\.3 s</);
});

test("shows a failure rate under 0.05% as <0.1%, not 0.0%", () => {
  const html = renderToStaticMarkup(
    <TraceTotals
      totals={{
        calls: 5_000,
        errors: 1,
        dollars: 0,
        cached: 0,
        p50: null,
        p95: null,
      }}
    />,
  );

  expect(html).toMatch(/>Failed<[\s\S]*?>1 \(&lt;0\.1%\)</);
});

test("shows a dash for the latency of a window with no calls", () => {
  const html = renderToStaticMarkup(
    <TraceTotals
      totals={{
        calls: 0,
        errors: 0,
        dollars: 0,
        cached: 0,
        p50: null,
        p95: null,
      }}
    />,
  );

  expect(html).toMatch(/>Failed<[\s\S]*?>0 \(0%\)</);
  expect(html).toMatch(/>Spend<[\s\S]*?>\$0</);
  expect(html).toMatch(/>p50 latency<[\s\S]*?>—</);
});
