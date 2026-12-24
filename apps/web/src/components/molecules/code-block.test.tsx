import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { CodeBlock, copyText } from "@/components/molecules/code-block";

describe("copyText", () => {
  test("resolves false when there is no clipboard", async () => {
    expect(await copyText("x", undefined)).toBe(false);
  });

  test("resolves false when the clipboard refuses", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));

    expect(await copyText("x", { writeText })).toBe(false);
  });

  test("resolves true after writing the text", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);

    expect(await copyText("x", { writeText })).toBe(true);
    expect(writeText).toHaveBeenCalledWith("x");
  });
});

describe("CodeBlock", () => {
  test("keeps its copy label and holds a polite status region for screen readers", () => {
    const html = renderToStaticMarkup(<CodeBlock>const a = 1;</CodeBlock>);

    expect(html).toContain('aria-label="Copy code"');
    expect(html).toMatch(/<[^>]*role="status"[^>]*class="[^"]*sr-only/);
  });
});
