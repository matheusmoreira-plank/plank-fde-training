import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import {
  EXAMPLES,
  Generator,
  missingParts,
} from "@/components/organisms/generator";

describe("Generator", () => {
  test("offers a description box, the button and 3 examples", () => {
    const html = renderToStaticMarkup(<Generator />);

    expect(html).toContain('aria-label="Describe a page"');
    expect(html).toContain("Build the page");
    expect(EXAMPLES.map((example) => example.label)).toEqual([
      "Operations dashboard",
      "Intake form",
      "Timeline",
    ]);
    for (const example of EXAMPLES) expect(html).toContain(example.label);
    // No page until one is asked for.
    expect(html).not.toContain("<section");
    expect(html).not.toContain("No page came back");
  });
});

describe("missingParts", () => {
  const card = {
    type: "Card",
    props: { title: "Timeline", description: null },
    children: ["timeline", "note"],
  };
  const note = {
    type: "Text",
    props: { text: "The 10 latest", tone: null },
    children: [],
  };

  test("counts the children a page refers to that never arrived", () => {
    expect(missingParts({ root: "card", elements: { card, note } })).toBe(1);
  });

  test("counts the root when its element never arrived", () => {
    expect(missingParts({ root: "page", elements: { note } })).toBe(1);
  });

  test("is 0 for a whole page, and before a page has a root", () => {
    expect(
      missingParts({
        root: "card",
        elements: {
          card,
          note,
          timeline: { type: "Timeline", props: { items: [] }, children: [] },
        },
      }),
    ).toBe(0);
    expect(missingParts({ root: "", elements: {} })).toBe(0);
    expect(missingParts(null)).toBe(0);
  });
});
