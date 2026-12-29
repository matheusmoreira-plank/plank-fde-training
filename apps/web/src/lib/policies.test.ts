import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  getPolicy,
  isPolicyFile,
  isPolicySlug,
  listPolicies,
  parsePolicy,
  type Policy,
  searchPolicies,
} from "@/lib/policies";

// cacheLife only works inside a Next.js cache scope, so it does nothing here.
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  cacheLife: () => {},
}));

// A spy on readFile proves a refused slug never reaches the file system.
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, readFile: vi.fn(actual.readFile) };
});

beforeEach(() => {
  vi.mocked(readFile).mockClear();
});

const dir = path.join(process.cwd(), "content", "knowledge", "policies");
const files = readdirSync(dir).filter(isPolicyFile);

describe("content/knowledge/policies", () => {
  test.each(files)("%s is named by a slug and validates", (file) => {
    const slug = file.slice(0, -".md".length);
    const policy = parsePolicy(
      slug,
      readFileSync(path.join(dir, file), "utf8"),
    );

    expect(isPolicySlug(slug)).toBe(true);
    expect(policy.body).not.toBe("");
  });

  test("lists every policy file, at least the first 8, sorted by title", async () => {
    const policies = await listPolicies();

    expect(policies.length).toBeGreaterThanOrEqual(8);
    expect(policies.map((policy) => `${policy.slug}.md`).toSorted()).toEqual(
      files.toSorted(),
    );
    expect(policies.map((policy) => policy.title)).toEqual(
      policies.map((policy) => policy.title).toSorted(),
    );
  });

  test("skips the agents' instructions for writing a policy", () => {
    expect(isPolicyFile("AGENTS.md")).toBe(false);
    expect(isPolicyFile("CLAUDE.md")).toBe(false);
    expect(isPolicyFile("remote-work.md")).toBe(true);
    expect(isPolicyFile("notes.txt")).toBe(false);
  });
});

const source = (frontMatter: string) =>
  `---\n${frontMatter}\n---\n\n## Shared hours\n\nBe online from 10:00.\n`;
const valid = [
  "title: Remote work",
  "owner: people",
  'updated: "2026-06-30"',
  "summary: Where you can work from.",
].join("\n");

describe("parsePolicy", () => {
  test("reads the front matter and the body", () => {
    expect(parsePolicy("remote-work", source(valid))).toEqual({
      slug: "remote-work",
      title: "Remote work",
      owner: "people",
      updated: "2026-06-30",
      summary: "Where you can work from.",
      body: "## Shared hours\n\nBe online from 10:00.",
    });
  });

  test.each([
    ["an owner that isn't a team", valid.replace("people", "no-such-team")],
    ["an unquoted date", valid.replace('"2026-06-30"', "2026-06-30")],
    ["a date that doesn't exist", valid.replace("2026-06-30", "2026-02-30")],
    ["a missing summary", valid.replace(/\nsummary: .*/, "")],
  ])("refuses %s and names the file", (_, frontMatter) => {
    expect(() => parsePolicy("remote-work", source(frontMatter))).toThrow(
      "content/knowledge/policies/remote-work.md",
    );
  });

  test("refuses JavaScript front matter instead of running it", () => {
    expect(() =>
      parsePolicy("remote-work", '---js\n{ title: "Remote work" }\n---\n'),
    ).toThrow("must be YAML");
  });
});

describe("getPolicy", () => {
  test("returns a policy with its body", async () => {
    const policy = await getPolicy("remote-work");

    expect(policy?.title).toBe("Remote work");
    expect(policy?.owner).toBe("people");
    expect(policy?.body).toContain("## Shared hours");
  });

  test("returns nothing for an unknown slug", async () => {
    expect(await getPolicy("no-such-policy")).toBeUndefined();
  });

  // ../policies/remote-work points at a real file, so only the slug check
  // keeps it out.
  test.each(["../package", "../policies/remote-work", "Remote-Work", ""])(
    "refuses %j before it reads a file",
    async (slug) => {
      expect(await getPolicy(slug)).toBeUndefined();
      expect(readFile).not.toHaveBeenCalled();
    },
  );
});

describe("searchPolicies", () => {
  function policy(slug: string, title: string, body: string): Policy {
    return {
      slug,
      title,
      owner: "support",
      updated: "2026-12-01",
      summary: "A policy.",
      body,
    };
  }

  test("counts each matching line once and each word in the title 3 times", async () => {
    const corpus = [
      policy(
        "travel",
        "Travel booking",
        "Book a refund flight.\nNothing else.",
      ),
      policy(
        "refunds",
        "Customer refunds",
        "Refunds up to $500: any support agent.\nA refund over $500 needs a lead.\nUnrelated line.",
      ),
    ];

    const matches = await searchPolicies("Who approves a refund?", corpus);

    expect(matches.map(({ slug, score }) => ({ slug, score }))).toEqual([
      // 2 lines, and "refund" in the title.
      { slug: "refunds", score: 5 },
      { slug: "travel", score: 1 },
    ]);
    expect(matches[0].lines).toEqual([
      "Refunds up to $500: any support agent.",
      "A refund over $500 needs a lead.",
    ]);
  });

  test("finds the refunds policy first for a refund question, among the real policies", async () => {
    const [first] = await searchPolicies(
      "Can a support agent approve a $250 refund alone?",
    );

    expect(first.slug).toBe("customer-refunds");
    expect(first.lines).toContain("- Up to $500: any support agent.");
  });

  test("finds nothing for a question of common words only", async () => {
    expect(await searchPolicies("What is it?")).toEqual([]);
  });
});

// The whole knowledge base, of which the policies are one section. Each `##`
// section is a search result, so each heading has to stand on its own.
describe("content/knowledge", () => {
  const root = path.join(process.cwd(), "content", "knowledge");
  const sections = ["faq", "it", "manuals", "people", "policies"];
  const documents = sections.flatMap((section) =>
    readdirSync(path.join(root, section))
      .filter(isPolicyFile)
      .map((file) => `${section}/${file}`),
  );

  test("holds 52 documents in 5 sections", () => {
    expect(
      readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .toSorted(),
    ).toEqual(sections);
    expect(documents).toHaveLength(52);
  });

  test.each(documents)(
    "%s has valid front matter and 3 to 6 headings that stand on their own",
    (document) => {
      const [section, file] = document.split("/");
      const slug = file.slice(0, -".md".length);
      const parsed = parsePolicy(
        slug,
        readFileSync(path.join(root, section, file), "utf8"),
      );
      const headings = [...parsed.body.matchAll(/^## (.+)$/gm)].map(
        (match) => match[1],
      );

      expect(isPolicySlug(slug)).toBe(true);
      expect(parsed.body.startsWith("## ")).toBe(true);
      expect(parsed.body).not.toMatch(/^# /m);
      expect(headings.length).toBeGreaterThanOrEqual(3);
      expect(headings.length).toBeLessThanOrEqual(6);
      for (const heading of headings) {
        expect(heading.split(/\s+/).length, heading).toBeGreaterThanOrEqual(2);
        expect(heading).not.toMatch(/^(Steps|Overview|Details|Notes)$/i);
      }
    },
  );
});
