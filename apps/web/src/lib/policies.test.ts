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

const dir = path.join(process.cwd(), "content", "policies");
const files = readdirSync(dir).filter(isPolicyFile);

describe("content/policies", () => {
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

  test("skips CLAUDE.md, the instructions for writing a policy", () => {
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
    ["an owner that isn't a team", valid.replace("people", "legal")],
    ["an unquoted date", valid.replace('"2026-06-30"', "2026-06-30")],
    ["a date that doesn't exist", valid.replace("2026-06-30", "2026-02-30")],
    ["a missing summary", valid.replace(/\nsummary: .*/, "")],
  ])("refuses %s and names the file", (_, frontMatter) => {
    expect(() => parsePolicy("remote-work", source(frontMatter))).toThrow(
      "content/policies/remote-work.md",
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
