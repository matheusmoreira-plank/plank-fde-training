import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import matter from "gray-matter";
import { cacheLife } from "next/cache";
import { z } from "zod";
import { TEAMS } from "@/lib/request-model";

// Company policies are Markdown files with front matter in content/policies,
// one per file, and the file name is the slug. This is the one module that
// reads them; an invalid file throws, so it fails the tests and the build.

const POLICIES_DIR = path.join(process.cwd(), "content", "policies");
const SLUG = /^[a-z0-9-]+$/;

export const policyFrontMatter = z.object({
  title: z.string().trim().min(1),
  owner: z.enum(TEAMS),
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

// The folder also holds CLAUDE.md, the instructions for writing a policy,
// which is not a policy itself.
export function isPolicyFile(file: string): boolean {
  return file.endsWith(".md") && file !== "CLAUDE.md";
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
      `content/policies/${slug}.md: ${z.prettifyError(parsed.error)}`,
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
    throw new Error(`content/policies/${invalid}.md: the name isn't a slug.`);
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
