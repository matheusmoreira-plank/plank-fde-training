import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { EXAMPLES, Generator } from "@/components/organisms/generator";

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
