import type { Spec } from "@json-render/core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  changedState,
  chartPoints,
  GeneratedUI,
  handlers,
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

describe("changedState", () => {
  test("copies all of the first state", () => {
    expect(changedState({}, { tab: "teams", latest: [] }, {})).toEqual({
      "/tab": "teams",
      "/latest": [],
    });
  });

  test("leaves out what the spec didn't change", () => {
    const before = { form: { title: "", team: "" }, tab: "teams" };
    const after = { form: { title: "", team: "it" }, tab: "teams" };

    expect(changedState(before, after, before)).toEqual({ "/form/team": "it" });
  });

  test("keeps what the person entered, even when the spec's value arrives after it", () => {
    // The person typed a title before the form's state streamed in.
    const typed = { form: { title: "New laptop" } };
    const after = { form: { title: "", details: "" } };

    expect(changedState({}, after, typed)).toEqual({ "/form/details": "" });
  });

  test("keeps a tab the person chose when the spec changes it", () => {
    expect(
      changedState({ tab: "teams" }, { tab: "status" }, { tab: "latest" }),
    ).toEqual({});
  });

  test("replaces an array whose items changed, even in place", () => {
    const latest = [{ title: "VPN" }];
    const before = structuredClone({ latest });
    latest.push({ title: "Refund" });

    expect(changedState(before, { latest }, before)).toEqual({
      "/latest": [{ title: "VPN" }, { title: "Refund" }],
    });
  });

  test("copies the values, so a later change to the spec isn't shared", () => {
    const after = { latest: [{ title: "VPN" }] };
    const changes = changedState({}, after, {});
    after.latest[0].title = "Changed";

    expect(changes["/latest"]).toEqual([{ title: "VPN" }]);
  });

  test("escapes keys that hold a slash or a tilde", () => {
    expect(changedState({}, { "a/b": 1, "c~d": 2 }, {})).toEqual({
      "/a~1b": 1,
      "/c~0d": 2,
    });
  });
});

describe("submit_request", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // The action's handler over a plain state object, as the page's store
  // would hold it, and the outcomes it wrote, in order.
  function page(state: Record<string, unknown>) {
    const written: unknown[] = [];
    const run = handlers(
      () => (update) => {
        state = update(state);
        written.push(state.submission);
      },
      () => state,
    ).submit_request;
    return { run, written, state: () => state };
  }

  function stubFetch() {
    const post = vi.fn(async (_url: string, init?: RequestInit) => {
      const input = JSON.parse(String(init?.body));
      return Response.json(
        {
          request: {
            ...input,
            id: "8f1c2a4e-5b6d-4e7f-9a0b-1c2d3e4f5a6b",
            status: "open",
            createdAt: "2026-12-21T15:00:00.000Z",
          },
        },
        { status: 201 },
      );
    });
    vi.stubGlobal("fetch", post);
    return post;
  }

  test("files the form's values and writes the outcome to /submission", async () => {
    const post = stubFetch();
    const { run, written } = page({});

    await run({
      title: "Second monitor",
      details: "For the people partner",
      team: "people",
      priority: "normal",
    });

    expect(JSON.parse(String(post.mock.calls[0][1]?.body))).toEqual({
      title: "Second monitor",
      details: "For the people partner",
      team: "people",
      priority: "normal",
    });
    expect(written).toEqual([
      { status: "filing", message: "Filing the request…" },
      {
        status: "filed",
        message:
          'Filed "Second monitor" for People. It\'s on the requests list.',
        requestId: "8f1c2a4e-5b6d-4e7f-9a0b-1c2d3e4f5a6b",
      },
    ]);
  });

  test("reads a field the model left out of the params from /form", async () => {
    const post = stubFetch();
    const { run } = page({ form: { title: "VPN access", team: "it" } });

    await run({ title: null, details: null, team: null, priority: null });

    expect(JSON.parse(String(post.mock.calls[0][1]?.body))).toMatchObject({
      title: "VPN access",
      team: "it",
    });
  });

  test("ignores a second press while the first is filing", async () => {
    const post = stubFetch();
    const { run, written } = page({
      submission: { status: "filing", message: "Filing the request…" },
    });

    await run({
      title: "VPN access",
      details: null,
      team: "it",
      priority: null,
    });

    expect(post).not.toHaveBeenCalled();
    expect(written).toEqual([]);
  });
});
