import type { Spec } from "@json-render/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import {
  chartPoints,
  GeneratedUI,
  numericColumns,
  registry,
} from "@/components/organisms/generated-ui";
import { catalog } from "@/lib/catalog";

function textOf(spec: Spec) {
  return renderToStaticMarkup(<GeneratedUI spec={spec} />)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
}

const dashboard: Spec = {
  root: "page",
  elements: {
    page: {
      type: "Page",
      props: { title: "Operations", description: "Live requests" },
      children: ["metrics", "chart", "table", "urgent"],
    },
    metrics: { type: "Grid", props: { columns: 2 }, children: ["open"] },
    open: {
      type: "Metric",
      props: { label: "Open requests", value: 1240, detail: "of 2,000" },
      children: [],
    },
    chart: {
      type: "BarChart",
      props: {
        title: "By team",
        bars: [{ label: "IT", value: 3 }],
        unit: null,
      },
      children: [],
    },
    table: {
      type: "Table",
      props: {
        caption: null,
        columns: [
          { key: "title", label: "Title" },
          { key: "age", label: "Days open" },
        ],
        rows: [{ title: "VPN access", age: 4 }],
      },
      children: [],
    },
    urgent: {
      type: "Alert",
      props: { title: "2 urgent requests", message: null, tone: "danger" },
      children: [],
    },
  },
};

describe("GeneratedUI", () => {
  test("has a component for every entry in the catalog, and no others", () => {
    expect(Object.keys(registry).sort()).toEqual(
      [...catalog.componentNames].sort(),
    );
  });

  test("draws every component with no props without throwing", () => {
    for (const name of catalog.componentNames) {
      expect(
        () =>
          textOf({
            root: "x",
            elements: { x: { type: name, props: {}, children: [] } },
          }),
        name,
      ).not.toThrow();
    }
  });

  test("draws a page from the catalog's components", () => {
    const text = textOf(dashboard);

    expect(text).toContain("Operations Live requests");
    expect(text).toContain("Open requests 1,240 of 2,000");
    expect(text).toContain("By team IT 3");
    expect(text).toContain("Title Days open VPN access 4");
    expect(text).toContain("2 urgent requests");
  });

  test("draws nothing for a component outside the catalog, and keeps its siblings", () => {
    const text = textOf({
      ...dashboard,
      elements: {
        ...dashboard.elements,
        urgent: {
          type: "Script",
          props: { src: "https://example.com/x.js" },
          children: [],
        },
      },
    });

    expect(text).toContain("Open requests");
    expect(text).not.toContain("example.com");
  });

  test("draws an empty list while its state hasn't arrived", () => {
    const text = textOf({
      root: "timeline",
      elements: {
        timeline: {
          type: "Timeline",
          props: { items: { $state: "/latest" } },
          children: [],
        },
      },
    });

    expect(text).toContain("Nothing to show.");
  });
});

describe("chartPoints", () => {
  test("keeps points with a number, reading numbers sent as strings", () => {
    expect(
      chartPoints([
        { label: "IT", value: 3 },
        { label: "Finance", value: "2" },
        { label: "People", value: "many" },
        { label: "Support" },
        "IT: 3",
      ]),
    ).toEqual([
      { label: "IT", value: 3 },
      { label: "Finance", value: 2 },
    ]);
    expect(chartPoints(undefined)).toEqual([]);
  });
});

describe("numericColumns", () => {
  test("aligns right the columns whose values are all numbers", () => {
    expect(
      numericColumns(
        ["title", "age", "empty", "mixed"],
        [
          { title: "VPN", age: 4, empty: null, mixed: 1 },
          { title: "Refund", age: 2, empty: null, mixed: "n/a" },
        ],
      ),
    ).toEqual(new Set(["age"]));
  });
});
