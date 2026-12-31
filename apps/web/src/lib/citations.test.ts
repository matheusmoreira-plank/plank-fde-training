import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, test } from "vitest";
import {
  type Assistant,
  askAndKeep,
  BUYER_QUESTIONS,
  citationRuns,
  citationsOf,
  isOurs,
} from "@/lib/citations";
import { query } from "@/lib/db";

beforeEach(async () => {
  await query("delete from citations");
});

describe("the buyer questions", () => {
  test("are the site's 5, in the site's words when they name WorkBot", () => {
    const site = readFileSync(
      join(import.meta.dirname, "../../../site/src/site.ts"),
      "utf8",
    );
    expect(BUYER_QUESTIONS).toHaveLength(5);
    for (const question of BUYER_QUESTIONS) {
      expect(site).toContain(`slug: "${question.slug}"`);
      expect(site).toContain(`question: "${question.branded}"`);
      expect(question.unbranded).not.toMatch(/workbot/i);
    }
  });
});

describe("isOurs", () => {
  test("counts the site's own pages and the repository's, and nothing else named WorkBot", () => {
    const site = "https://workbot.example";
    expect(
      isOurs("https://workbot.example/questions/what-is-workbot", site),
    ).toBe(true);
    expect(
      isOurs(
        "https://github.com/matheusmoreira-plank/plank-fde-training/blob/main/docs/hosting.md",
        site,
      ),
    ).toBe(true);
    expect(isOurs("https://workbot-site.vercel.app/", site)).toBe(false);
    expect(isOurs("https://github.com/someone-else/workbot", site)).toBe(false);
    // Another repository whose name starts the same isn't WorkBot's.
    expect(
      isOurs(
        "https://github.com/matheusmoreira-plank/plank-fde-training-archive",
        site,
      ),
    ).toBe(false);
    expect(
      isOurs(
        "https://github.com/matheusmoreira-plank/plank-fde-training/",
        site,
      ),
    ).toBe(true);
    expect(isOurs("not a url", site)).toBe(false);
    // With no site address yet, only the repository counts.
    expect(isOurs("https://workbot.example/", undefined)).toBe(false);
  });
});

describe("askAndKeep", () => {
  const assistant = (sources: string[]): Assistant => ({
    name: "fake",
    ask: async () => ({
      model: "fake-model",
      text: "WorkBot is a back-office assistant. It routes requests.",
      sources: sources.map((url) => ({ url, title: url })),
    }),
  });

  test("keeps each answer's sources, whether WorkBot is among them, and its first sentence", async () => {
    const [first, second] = BUYER_QUESTIONS;
    await askAndKeep(
      "run-1",
      assistant([
        "https://github.com/matheusmoreira-plank/plank-fde-training",
        "https://example.com/other",
      ]),
      first,
      "branded",
    );
    await askAndKeep(
      "run-1",
      assistant(["https://example.com/other"]),
      second,
      "unbranded",
    );

    const rows = await citationsOf("run-1");
    expect(rows.map((row) => [row.slug, row.form, row.ours])).toEqual([
      [first.slug, "branded", true],
      [second.slug, "unbranded", false],
    ]);
    expect(rows[0]).toMatchObject({
      question: first.branded,
      model: "fake-model",
      opening: "WorkBot is a back-office assistant.",
      error: null,
    });
    expect(rows[1].sources).toEqual([
      { url: "https://example.com/other", title: "https://example.com/other" },
    ]);
    expect(await citationRuns()).toMatchObject([
      { run: "run-1", asked: 2, cited: 1, failed: 0 },
    ]);
  });

  test("asks nothing again on a retried step: the run's row is found and returned", async () => {
    let asks = 0;
    const counting: Assistant = {
      name: "fake",
      ask: async () => {
        asks++;
        return { model: "fake-model", text: "One.", sources: [] };
      },
    };
    const first = await askAndKeep(
      "run-3",
      counting,
      BUYER_QUESTIONS[0],
      "branded",
    );
    const again = await askAndKeep(
      "run-3",
      counting,
      BUYER_QUESTIONS[0],
      "branded",
    );
    expect(again.id).toBe(first.id);
    expect(asks).toBe(1);
    expect(await citationRuns()).toMatchObject([{ run: "run-3", asked: 1 }]);
  });

  test("keeps a question whose asking failed, with its error, so the run's count says what was asked", async () => {
    const failing: Assistant = {
      name: "fake",
      ask: async () => {
        throw new Error("The search tool is unavailable.");
      },
    };
    const row = await askAndKeep(
      "run-2",
      failing,
      BUYER_QUESTIONS[0],
      "branded",
    );
    expect(row).toMatchObject({
      ours: false,
      sources: [],
      error: "The search tool is unavailable.",
    });
    expect(await citationRuns()).toMatchObject([
      { run: "run-2", asked: 1, cited: 0, failed: 1 },
    ]);
  });
});
