import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { Progress } from "@/components/atoms/progress";

describe("Progress", () => {
  test("tells assistive technology the value it shows", () => {
    const html = renderToStaticMarkup(<Progress value={40} />);

    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="40"');
    expect(html).toContain('data-state="loading"');
    expect(html).toContain("translateX(-60%)");
  });
});
