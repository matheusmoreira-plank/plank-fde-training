import { describe, expect, test } from "vitest";
import { z } from "zod";
import { catalog } from "./catalog";

const components = catalog.data.components;

describe("catalog", () => {
  test("has at least 15 components", () => {
    expect(catalog.componentNames.length).toBeGreaterThanOrEqual(15);
    expect(catalog.componentNames).toHaveLength(22);
  });

  test("its prompt names the main components and the submit_request action", () => {
    const prompt = catalog.prompt();

    for (const name of [
      "Page",
      "Grid",
      "Card",
      "Metric",
      "Table",
      "BarChart",
      "LineChart",
      "PieChart",
      "Timeline",
      "Tabs",
      "Form",
      "Input",
      "Select",
      "Button",
    ]) {
      expect(prompt).toContain(`- ${name}: {`);
    }
    expect(prompt).toContain("- submit_request: Files a WorkBot request");
    expect(prompt).toContain("AVAILABLE COMPONENTS (22)");
  });

  test("every prop is required, with null where there is nothing", () => {
    for (const [name, component] of Object.entries(components)) {
      const json = z.toJSONSchema(component.props) as {
        properties: Record<string, unknown>;
        required?: string[];
      };
      expect(json.required ?? [], name).toEqual(Object.keys(json.properties));
    }
  });

  test("a grid takes 2 to 4 columns", () => {
    const grid = components.Grid.props;

    expect(grid.safeParse({ columns: 1 }).success).toBe(false);
    expect(grid.safeParse({ columns: 3 }).success).toBe(true);
    expect(grid.safeParse({ columns: 5 }).success).toBe(false);
  });

  test("badges and alerts take a tone from a fixed list", () => {
    expect(
      components.Badge.props.safeParse({ label: "Urgent", tone: "danger" })
        .success,
    ).toBe(true);
    expect(
      components.Badge.props.safeParse({ label: "Urgent", tone: "red" })
        .success,
    ).toBe(false);
    expect(
      components.Alert.props.safeParse({
        title: "Filed",
        message: null,
        tone: "loud",
      }).success,
    ).toBe(false);
  });

  test("a metric's value is a string or a number", () => {
    const metric = components.Metric.props;

    expect(
      metric.safeParse({ label: "Budget", value: "$1,240", detail: null })
        .success,
    ).toBe(true);
    expect(
      metric.safeParse({ label: "Open", value: 17, detail: null }).success,
    ).toBe(true);
  });

  test("submit_request takes the request's teams and priorities", () => {
    const params = catalog.data.actions.submit_request.params;

    expect(
      params.safeParse({
        title: "New laptop",
        details: null,
        team: "it",
        priority: "high",
      }).success,
    ).toBe(true);
    expect(
      params.safeParse({
        title: "New laptop",
        details: null,
        team: "no-such-team",
        priority: "high",
      }).success,
    ).toBe(false);
  });

  test("a spec built from the catalog validates, and an unknown component doesn't", () => {
    const page = {
      root: "page",
      elements: {
        page: {
          type: "Page",
          props: { title: "Requests", description: null },
          children: ["open"],
        },
        open: {
          type: "Metric",
          props: { label: "Open", value: 4, detail: null },
          children: [],
        },
      },
    };

    expect(catalog.validate(page).success).toBe(true);
    expect(
      catalog.validate({
        ...page,
        elements: {
          ...page.elements,
          open: { type: "Script", props: { src: "x.js" }, children: [] },
        },
      }).success,
    ).toBe(false);
  });
});
