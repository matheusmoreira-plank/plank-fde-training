import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { CopyFreshness } from "@/components/organisms/copy-freshness";
import type { CacheSummary } from "@/lib/cache-model";
import { formatLag } from "@/lib/ticket-model";

const NO_READS: CacheSummary = {
  reads: 0,
  hits: 0,
  stale: 0,
  misses: 0,
  medianAge: null,
};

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
        cache={NO_READS}
      />,
    );

    expect(html.match(/data-slot="card"/g)).toHaveLength(5);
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
        cache={NO_READS}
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
        cache={NO_READS}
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
        cache={NO_READS}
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

describe("CopyFreshness's page cache", () => {
  test("shows the hit rate, how the reads ended and the median age served", () => {
    const html = renderToStaticMarkup(
      <CopyFreshness
        freshness={null}
        cache={{ reads: 3, hits: 2, stale: 0, misses: 1, medianAge: 720 }}
      />,
    );

    // With no ticketing system, the page cache's card alone.
    expect(html.match(/data-slot="card"/g)).toHaveLength(1);
    expect(html).toMatch(
      />Page cache<[\s\S]*?>66% hits<[\s\S]*?Over 3 reads in the last day: 2 fresh, 0 stale and 1 miss\. The median age served was 12 min\./,
    );
  });

  test("rounds the rate down, so 100% means every read", () => {
    const html = renderToStaticMarkup(
      <CopyFreshness
        freshness={null}
        cache={{ reads: 200, hits: 199, stale: 0, misses: 1, medianAge: 60 }}
      />,
    );

    expect(html).toContain(">99% hits<");
  });

  test("gives a whole share exactly", () => {
    const html = renderToStaticMarkup(
      <CopyFreshness
        freshness={null}
        cache={{ reads: 100, hits: 29, stale: 0, misses: 71, medianAge: 60 }}
      />,
    );

    expect(html).toContain(">29% hits<");
  });

  test("says when no read came from the cache, or none was made", () => {
    const missed = renderToStaticMarkup(
      <CopyFreshness
        freshness={null}
        cache={{ reads: 2, hits: 0, stale: 0, misses: 2, medianAge: null }}
      />,
    );
    const none = renderToStaticMarkup(
      <CopyFreshness freshness={null} cache={NO_READS} />,
    );

    expect(missed).toContain(
      "Over 2 reads in the last day: 0 fresh, 0 stale and 2 misses. None came from the cache.",
    );
    expect(none).toContain(
      "No page read in the last day; read_url keeps a page an hour.",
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
