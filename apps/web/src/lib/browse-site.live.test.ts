import { describe, expect, test } from "vitest";
import { browseSite } from "@/lib/browse-site";
import { chatModel } from "@/lib/chat";
import type { Usage } from "@/lib/providers";

// The real browser (pnpm test:live), on the Chrome installed on this machine
// and the small model, with browse_site's own browser: one kept to public
// addresses, with no home site.

describe("browse_site, live", () => {
  test("works a public page in its own browser", async () => {
    const spent: Usage[] = [];
    const tool = browseSite({
      model: chatModel({ size: "small" }),
      spend: (usage) => spent.push(usage),
    });

    const result = await tool.run({
      url: "https://en.wikipedia.org/wiki/Hypertext_Transfer_Protocol",
      task: "Report the article's title, the large heading at the top, word for word.",
    });
    console.info(result, spent);

    // The browser's answer, not the fallback's page text.
    expect(result).not.toContain("could not finish");
    expect(result).toContain("HTTP");
    expect(spent.length).toBeGreaterThan(0);
  });
});
