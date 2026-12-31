import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import ResearchPage from "@/app/research/page";
import {
  type Claim,
  confidenceOf,
  dossier,
  findingConfidence,
  type Source,
  weakestFinding,
} from "@/research";
import { dossierData } from "@/research-data";

// The dossier's checks (Day 39), run with the AEO checklist: every claim
// shows its sources and a label computed from them, and the dossier names
// its weakest finding.

const source = (
  id: string,
  kind: Source["kind"],
  publisher: string,
  extra: Partial<Source> = {},
): Source => ({
  id,
  url: `https://${publisher.toLowerCase().replace(/\s+/g, "")}.example/${id}`,
  title: id,
  publisher,
  kind,
  method: null,
  published: "2026",
  via: "page",
  ...extra,
});

const claim = (sources: string[]): Claim => ({
  id: "c",
  part: "orders",
  claim: "A claim.",
  support: sources.map((id) => ({ source: id, quote: "a quote" })),
  agreement: sources.length > 1 ? "agrees" : "single",
  note: "",
});

describe("the confidence rule", () => {
  const sources = [
    source("press-1", "trade-press", "LBM Journal"),
    source("press-2", "trade-press", "HBSDealer"),
    source("press-3", "trade-press", "LBM Journal"),
    source("survey", "survey", "NLBMDA", {
      method: "Online survey of 312 dealers",
    }),
    source("vendor", "vendor", "A Vendor"),
    source("excerpt-1", "trade-press", "ProSales", { via: "search-excerpt" }),
    source("excerpt-2", "trade-press", "Home Channel News", {
      via: "search-excerpt",
    }),
  ];

  test("is high for 2 independent publishers, or a survey with a method", () => {
    expect(confidenceOf(claim(["press-1", "press-2"]), sources)).toBe("high");
    expect(confidenceOf(claim(["survey"]), sources)).toBe("high");
  });

  test("takes a survey's method only when it gives its sample, and doesn't say it's missing", () => {
    const surveys = [
      source("stated", "survey", "IOFM", {
        method: "Benchmark survey of 200-plus AP departments",
      }),
      source("unstated", "survey", "Ardent", {
        method: "Introduces the report; sample size not stated",
      }),
      source("none", "survey", "Panorama", {
        method: "Press release; method not in the release",
      }),
    ];
    expect(confidenceOf(claim(["stated"]), surveys)).toBe("high");
    expect(confidenceOf(claim(["unstated"]), surveys)).toBe("medium");
    expect(confidenceOf(claim(["none"]), surveys)).toBe("medium");
  });

  test("is medium for one credible source, as 2 articles by one publisher are", () => {
    expect(confidenceOf(claim(["press-1"]), sources)).toBe("medium");
    expect(confidenceOf(claim(["press-1", "press-3"]), sources)).toBe("medium");
    expect(confidenceOf(claim(["press-1", "vendor"]), sources)).toBe("medium");
  });

  test("counts 2 pages of one publisher as one, whatever they report or are hosted by", () => {
    const pages = [
      source("a", "trade-press", "Ardent Partners (Payables Place)"),
      source("b", "trade-press", "Ardent Partners"),
      source("c", "trade-press", "Webb Analytics, via EIN Presswire"),
      source("d", "trade-press", "Webb Analytics"),
    ];
    expect(confidenceOf(claim(["a", "b"]), pages)).toBe("medium");
    expect(confidenceOf(claim(["c", "d"]), pages)).toBe("medium");
  });

  test("is low for a vendor's claim alone", () => {
    expect(confidenceOf(claim(["vendor"]), sources)).toBe("low");
  });

  test("holds a claim on search excerpts alone to medium", () => {
    expect(confidenceOf(claim(["excerpt-1", "excerpt-2"]), sources)).toBe(
      "medium",
    );
  });
});

describe("the published dossier", () => {
  test("is about 50 sources or more, and every claim cites a source it lists, with a quote", () => {
    expect(dossier.question.length).toBeGreaterThan(20);
    expect(dossier.sources.length).toBeGreaterThanOrEqual(50);
    const ids = new Set(dossier.sources.map((each) => each.id));
    expect(ids.size).toBe(dossier.sources.length);
    for (const each of dossier.claims) {
      expect(each.support.length, each.id).toBeGreaterThan(0);
      for (const support of each.support) {
        expect(
          ids.has(support.source),
          `${each.id} cites ${support.source}`,
        ).toBe(true);
        expect(support.quote.length, each.id).toBeGreaterThan(0);
      }
    }
  });

  test("rests each finding on claims it has, and names its weakest", () => {
    const claims = new Set(dossier.claims.map((each) => each.id));
    for (const finding of dossier.findings) {
      expect(finding.claims.length, finding.id).toBeGreaterThan(0);
      for (const id of finding.claims) expect(claims.has(id), id).toBe(true);
    }
    const weakest = weakestFinding();
    for (const finding of dossier.findings) {
      const order = ["low", "medium", "high"];
      expect(order.indexOf(findingConfidence(weakest))).toBeLessThanOrEqual(
        order.indexOf(findingConfidence(finding)),
      );
    }
  });

  test("shows every claim with its sources and its label, and the weakest finding by name, in the HTML", () => {
    const html = renderToStaticMarkup(<ResearchPage />);
    for (const each of dossier.claims) {
      expect(html).toContain(`id="${each.id}"`);
    }
    expect(html).toContain("The weakest finding is");
    expect(html).toContain(
      weakestFinding()
        .title.replace(/'/g, "&#x27;")
        .replace(/&(?!#)/g, "&amp;"),
    );
    expect(html).toMatch(/High confidence|Medium confidence|Low confidence/);
  });

  test("publishes the same as data, each label computed, under its license", () => {
    const data = dossierData();
    expect(data.license).toBe("CC BY 4.0");
    expect(data.weakestFinding).toBe(weakestFinding().id);
    for (const each of data.claims) {
      expect(each.confidence).toBe(confidenceOf(each));
    }
  });
});
