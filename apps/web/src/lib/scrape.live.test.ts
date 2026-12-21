import { describe, expect, test } from "vitest";
import { z } from "zod";
import { chatModel } from "@/lib/chat";
import { scrape } from "@/lib/scrape";

// The scraper on a real site (pnpm test:live), on the small model. A page of
// Hacker News holds 30 stories, so more than 30 proves the scraper followed
// the "More" link to the second page. Its robots.txt asks for 30 seconds
// between requests, so the test waits that long between the 2 pages.

const Story = z.object({
  title: z.string().describe("The story's title, as written."),
  points: z
    .string()
    .nullable()
    .describe("Its points as written, such as '128 points', or null."),
});

describe("scrape, live", () => {
  test("reads the first 2 pages of Hacker News", async () => {
    const result = await scrape(
      "https://news.ycombinator.com/news",
      Story,
      chatModel({ size: "small" }),
      { pages: 2, pause: 30_000 },
    );
    console.info(
      result.pages.map((page) => `${page.url}: ${page.items} stories`),
      result.usage,
    );

    expect(result.pages.map((page) => page.url)).toEqual([
      "https://news.ycombinator.com/news",
      "https://news.ycombinator.com/news?p=2",
    ]);
    expect(result.items.length).toBeGreaterThan(30);
  });
});
