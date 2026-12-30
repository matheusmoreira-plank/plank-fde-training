import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import matter from "gray-matter";
import { cacheLife } from "next/cache";
import { z } from "zod";

// Company policies are Markdown files with front matter in the knowledge
// base's policies section, content/knowledge/policies, one per file, and the
// file name is the slug. This is the one module that
// reads them; an invalid file throws, so it fails the tests and the build.

const POLICIES_DIR = path.join(
  process.cwd(),
  "content",
  "knowledge",
  "policies",
);
const SLUG = /^[a-z0-9-]+$/;

export const policyFrontMatter = z.object({
  title: z.string().trim().min(1),
  // A team's id. The knowledge base is one per deployment, the first
  // customer's, so a tenant without that team shows the id
  // (customer.test.ts checks the deployed customer's own owners).
  owner: z.string().regex(/^[a-z]+$/),
  // YAML turns an unquoted 2026-11-03 into a Date and rolls 2026-02-30 over
  // to March, so the date must be a quoted string.
  updated: z.iso.date({ error: 'Write updated as a quoted "YYYY-MM-DD".' }),
  summary: z.string().trim().min(1),
});

export type PolicySummary = z.infer<typeof policyFrontMatter> & {
  slug: string;
};
export type Policy = PolicySummary & { body: string };

export function isPolicySlug(slug: string): boolean {
  return SLUG.test(slug);
}

// Only Markdown files are policies; the coding agents' instruction files, as
// the knowledge base has at its root (AGENTS.md, and a CLAUDE.md that imports
// it), are not.
const INSTRUCTION_FILES = new Set(["AGENTS.md", "CLAUDE.md"]);

export function isPolicyFile(file: string): boolean {
  return file.endsWith(".md") && !INSTRUCTION_FILES.has(file);
}

export function parsePolicy(slug: string, source: string): Policy {
  const { data, content } = matter(source, {
    // Front matter is YAML. gray-matter would eval a `---js` block.
    engines: {
      javascript: () => {
        throw new Error("Policy front matter must be YAML.");
      },
    },
  });
  const parsed = policyFrontMatter.safeParse(data);
  if (!parsed.success) {
    throw new Error(
      `content/knowledge/policies/${slug}.md: ${z.prettifyError(parsed.error)}`,
    );
  }
  return { slug, ...parsed.data, body: content.trim() };
}

async function readPolicy(slug: string): Promise<Policy> {
  const source = await readFile(path.join(POLICIES_DIR, `${slug}.md`), "utf8");
  return parsePolicy(slug, source);
}

// The files only change with a deploy, so each one is parsed once per cache
// lifetime and the pages that read them prerender at build time.
export async function listPolicies(): Promise<Policy[]> {
  "use cache";
  cacheLife("max");
  return readPolicies();
}

// Every policy, read from the files now. Next.js's cache works only inside
// Next.js, so code that runs outside it, such as the terminal chat's
// research, reads through this.
export async function readPolicies(): Promise<Policy[]> {
  const slugs = (await readdir(POLICIES_DIR))
    .filter(isPolicyFile)
    .map((file) => file.slice(0, -".md".length));
  const invalid = slugs.find((slug) => !isPolicySlug(slug));
  if (invalid !== undefined) {
    throw new Error(
      `content/knowledge/policies/${invalid}.md: the name isn't a slug.`,
    );
  }

  const policies = await Promise.all(slugs.map(readPolicy));
  return policies.sort((a, b) => a.title.localeCompare(b.title));
}

export async function getPolicy(slug: string): Promise<Policy | undefined> {
  // Refuse anything that isn't a slug, such as ../package, before it
  // reaches the file system.
  if (!isPolicySlug(slug)) return undefined;
  return readCachedPolicy(slug);
}

async function readCachedPolicy(slug: string): Promise<Policy | undefined> {
  "use cache";
  cacheLife("max");

  try {
    return await readPolicy(slug);
  } catch (error) {
    if (isMissingFile(error)) return undefined;
    throw error;
  }
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export type PolicyMatch = {
  slug: string;
  title: string;
  score: number;
  // The policy's lines that mention a word of the question, in order.
  lines: string[];
};

// Words too common to tell the policies apart.
const STOP_WORDS = new Set(
  "a about after all alone also an and any are as at be by can could do does for from get has have how if in into is it its may me more my no not of on or our should so than that the their them then there they this to up was we what when where which who why will with without would you your".split(
    " ",
  ),
);

// The question's words, lower case, without the common ones.
function wordsOf(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z0-9$]+/g) ?? [];
  return [
    ...new Set(
      words.filter((word) => word.length > 1 && !STOP_WORDS.has(word)),
    ),
  ];
}

// A word matches the start of a word in the text, so "refund" finds
// "refunds" and "approve" finds "approves".
function mentions(text: string, word: string): boolean {
  const escaped = word.replace(/[$]/g, "\\$");
  return new RegExp(`(^|[^a-z0-9])${escaped}`, "i").test(text);
}

// The policies that mention the question's words, best first. Each line that
// matches counts once, and each of the question's words in the title counts 3
// times. Plain word matching is enough for a corpus of a few documents.
export async function searchPolicies(
  question: string,
  policies?: readonly Policy[],
): Promise<PolicyMatch[]> {
  const words = wordsOf(question);
  if (words.length === 0) return [];
  const corpus = policies ?? (await readPolicies());
  return corpus
    .map((policy) => {
      const lines = policy.body
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line && words.some((word) => mentions(line, word)));
      const inTitle = words.filter((word) => mentions(policy.title, word));
      return {
        slug: policy.slug,
        title: policy.title,
        score: lines.length + 3 * inTitle.length,
        lines,
      };
    })
    .filter((match) => match.score > 0)
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
}
