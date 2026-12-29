import { describe, expect, test } from "vitest";
import { investigate } from "@/lib/investigate";
import { modelFor } from "@/lib/routing";

// Calls the real API (pnpm test:live) on the route the live config gives
// the research task, Claude Haiku 5.5, so the run costs a few cents. One
// question needs both of the agent's sources: the vendor onboarding policy
// in the knowledge base, and a book's price on books.toscrape.com, a public
// store built for scraping practice.

const STORE =
  "https://books.toscrape.com/catalogue/a-light-in-the-attic_1000/index.html";

describe("investigation, live", () => {
  test("reads the vendor onboarding policy and a public store page, and reports from both", async () => {
    const result = await investigate(
      `We'd buy about 100 copies a year of the book at ${STORE} from a new supplier. What does one copy cost there, and under our vendor onboarding policy, does the supplier need onboarding and how long does it take?`,
      modelFor("research"),
      { braveKey: "" },
    );
    console.log(
      [
        ...result.log.map((entry) =>
          entry.kind === "thought"
            ? `· ${entry.text}`
            : entry.kind === "tool"
              ? `⚙ ${entry.name}${entry.failed ? " ✗" : ""}`
              : `✓ ${entry.outcome}, ${entry.steps} steps, $${entry.dollars.toFixed(4)}`,
        ),
        result.report,
        `$${result.total.toFixed(4)}, ${result.stopped}`,
      ].join("\n"),
    );
    const calls = result.log.flatMap((entry) =>
      entry.kind === "tool" && !entry.failed ? [entry.name] : [],
    );

    expect(result.stopped).toBe("answered");
    expect(calls).toContain("cat");
    expect(
      calls.some((name) => name === "read_url" || name === "browse_site"),
    ).toBe(true);
    expect(calls.at(-1)).toBe("write_report");
    // Both sources, saved and cited in brackets: the policy's 10 business
    // days and the page's price.
    for (const source of ["policies/vendor-onboarding", "books.toscrape.com"]) {
      expect(
        result.findings.some((finding) => finding.source.includes(source)),
        source,
      ).toBe(true);
    }
    expect(result.report).toMatch(/\[policies\/vendor-onboarding[^\]]*\]/);
    expect(result.report).toMatch(/\[https:\/\/books\.toscrape\.com[^\]]*\]/);
    expect(result.report).toContain("51.77");
    expect(result.report).toMatch(/10 business days/);
    expect(result.total).toBeGreaterThan(0);
    expect(result.total).toBeLessThan(0.3);
  });
});
