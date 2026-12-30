import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { CopyFreshness } from "@/components/organisms/copy-freshness";
import { formatLag } from "@/lib/ticket-model";

describe("CopyFreshness", () => {
  test("shows the copy's size, each path's median lag and the reconciliation", () => {
    const html = renderToStaticMarkup(
      <CopyFreshness
        freshness={{
          issues: 62,
          requests: 1,
          lags: {
            webhook: { median: 2, changes: 3 },
            pull: { median: 80, changes: 1 },
          },
          dropped: {},
          reconciliation: {
            reconciledAt: "2026-12-29T04:00:12.000Z",
            listed: 62,
            missed: 1,
            gone: 0,
            complete: true,
          },
        }}
      />,
    );

    expect(html.match(/data-slot="card"/g)).toHaveLength(4);
    expect(html).toMatch(
      />The copy<[\s\S]*?>62 issues<[\s\S]*?Beside 1 request/,
    );
    expect(html).toMatch(
      />Lag by webhook<[\s\S]*?>2 s<[\s\S]*?over 3 changes in the last day/,
    );
    expect(html).toMatch(/>Lag by pull<[\s\S]*?>80 s<[\s\S]*?over 1 change in/);
    expect(html).toMatch(
      />Reconciliation<[\s\S]*?>1 missed, 0 gone<[\s\S]*?Across 62 issues, at/,
    );
    expect(html).toContain('dateTime="2026-12-29T04:00:12.000Z"');
  });

  test("says when a path changed nothing and no reconciliation ran", () => {
    const html = renderToStaticMarkup(
      <CopyFreshness
        freshness={{
          issues: 0,
          requests: 0,
          lags: {},
          dropped: {},
          reconciliation: null,
        }}
      />,
    );

    expect(html).toContain("No lag measured for deliveries in the last day.");
    expect(html).toContain(
      "No lag measured for pulls in the last day; a backfill measures none.",
    );
    expect(html).toContain(
      "None in the last day; it runs every night at 04:00 UTC.",
    );
  });

  test("says a reconciliation's chain isn't done, and no more", () => {
    const html = renderToStaticMarkup(
      <CopyFreshness
        freshness={{
          issues: 5,
          requests: 0,
          lags: {},
          dropped: {},
          reconciliation: {
            reconciledAt: "2026-12-29T04:00:12.000Z",
            listed: 300,
            missed: 0,
            gone: 0,
            complete: false,
          },
        }}
      />,
    );

    expect(html).toContain("in a chain not done yet: the next run reads on.");
    expect(html).not.toContain("dropped no row");
  });
});

describe("CopyFreshness's drops", () => {
  test("says a path's drops, which have no lag to measure", () => {
    const html = renderToStaticMarkup(
      <CopyFreshness
        freshness={{
          issues: 4,
          requests: 0,
          lags: { pull: { median: 80, changes: 1 } },
          dropped: { webhook: 1, pull: 2 },
          reconciliation: null,
        }}
      />,
    );

    expect(html).toContain(
      "No change to measure in the last day. It dropped 1 issue too.",
    );
    expect(html).toContain(
      "The median over 1 change in the last day. It dropped 2 issues too.",
    );
  });
});

describe("formatLag", () => {
  test("reads seconds, then minutes, hours and days", () => {
    expect(
      [2, 80.4, 119, 120, 5400, 7200, 90_000, 172_800].map(formatLag),
    ).toEqual([
      "2 s",
      "80 s",
      "119 s",
      "2 min",
      "90 min",
      "2 h",
      "25 h",
      "2 d",
    ]);
  });
});
