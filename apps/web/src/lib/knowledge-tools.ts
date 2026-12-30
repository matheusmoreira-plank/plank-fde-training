import { z } from "zod";
import { customer } from "@/lib/customer";
import { type Embedder, voyageEmbedder } from "@/lib/embeddings";
import {
  chunksOf,
  find,
  getDocument,
  grep,
  listDocuments,
  SECTIONS,
  type Section,
} from "@/lib/knowledge";
import { tool, type Tool } from "@/lib/tool";

// The knowledge base's tools, which work like a filesystem: find locates the
// sections that answer a question, ls shows what's there, cat reads one
// section and grep finds an exact phrase. Each returns only what was asked
// for, so the model holds paths and reads just what it needs.
//
// A set of tools is built for some sections and sees nothing outside them.
// A path outside them is "not found", like a wrong one, so the tools don't
// reveal what exists.

// The examples the tools' descriptions give, from the customer's own
// documents (content/customer.json).
const EXAMPLES = customer.examples;

// A phrase as a pattern grep matches it by: its regular expression's
// special characters escaped, as \$500.
export function asPattern(phrase: string): string {
  return phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// What a customer may read, from the customer's configuration
// (content/customer.json): the public web chat gets tools over these only.
export const customerSections: readonly Section[] = customer.customerSections;

const MAX_SECTION_TEXT = 6_000;

function notFound(path: string): Error {
  return new Error(
    `There is no document at ${path}. Use ls or find to see the paths.`,
  );
}

export function knowledgeTools(
  sections: readonly Section[] = SECTIONS,
  embedder: Embedder | undefined = voyageEmbedder(),
): Tool[] {
  const allowed = (name: string): name is Section =>
    (sections as readonly string[]).includes(name);
  // Built for the sections customers may read, they are the public's; over
  // any other section, a viewer's or above.
  const access = sections.every((section) =>
    (customer.customerSections as readonly string[]).includes(section),
  )
    ? "public"
    : "viewer";

  return [
    tool({
      name: "find",
      access: access,
      description:
        "Searches the knowledge base for the sections that best answer a question, and returns up to 10, each with its path (document#heading), a score and the start of its text. Call it to start, with the question in your own words, then cat the paths that look right: the excerpts are only a preview, so read a section before you answer from it.",
      input: z.object({
        query: z.string().min(1).max(300).describe("The question or topic"),
      }),
      async run({ query }) {
        const { mode, hits } = await find(query, embedder, sections);
        const how =
          mode === "meaning"
            ? "Searched by meaning."
            : "Searched by words, since the knowledge base has no embeddings.";
        if (hits.length === 0) {
          return `${how} Nothing matched. Try other words, or ls to browse.`;
        }
        return [
          how,
          ...hits.map(
            (hit, index) =>
              `${index + 1}. ${hit.path}#${hit.heading} (${hit.title}, score ${hit.score})\n   ${hit.excerpt}`,
          ),
        ].join("\n");
      },
    }),
    tool({
      name: "ls",
      access: access,
      description: `Lists what's in the knowledge base: with no path, its sections; with a section such as "${EXAMPLES.document.split("/")[0]}", its documents; with a document such as "${EXAMPLES.document}", its headings. Call it to see the shape of a section or document before you cat it.`,
      input: z.object({
        path: z
          .string()
          .max(200)
          .default("")
          .describe('A section, a document, or "" for the sections'),
      }),
      async run({ path }) {
        const target = path.replace(/^\/+|\/+$/g, "");
        if (!target) {
          const counts = await Promise.all(
            sections.map(
              async (section) =>
                `${section}/ (${(await listDocuments([section])).length} documents)`,
            ),
          );
          return counts.join("\n");
        }
        if (!target.includes("/")) {
          if (!allowed(target)) throw notFound(target);
          const documents = await listDocuments([target]);
          return documents
            .map(
              (document) =>
                `${document.path}: ${document.title}. ${document.summary}`,
            )
            .join("\n");
        }
        const document = await getDocument(target, sections);
        if (!document) throw notFound(target);
        return [
          `${document.path}: ${document.title}`,
          ...chunksOf(document).map(
            (chunk) => `  ${document.path}#${chunk.heading}`,
          ),
        ].join("\n");
      },
    }),
    tool({
      name: "cat",
      access: access,
      description: `Reads one section of a document by its path and heading, such as "${EXAMPLES.section}", or a whole document by its path alone. Call it to read the paths find or ls gave, and quote figures exactly as it shows them.`,
      input: z.object({
        path: z
          .string()
          .min(1)
          .max(300)
          .describe("document#heading, or a document's path"),
      }),
      async run({ path }) {
        const [documentPath, heading] = path.split("#", 2);
        const document = await getDocument(documentPath.trim(), sections);
        if (!document) throw notFound(documentPath.trim());
        const source = `${document.path} (${document.title}, owned by ${document.owner}, updated ${document.updated})`;
        if (heading === undefined || !heading.trim()) {
          return `${source}\n\n${document.body}`.slice(0, MAX_SECTION_TEXT * 3);
        }
        const chunk = chunksOf(document).find(
          (candidate) =>
            candidate.heading.toLowerCase() === heading.trim().toLowerCase(),
        );
        if (!chunk) {
          throw new Error(
            `There is no section "${heading.trim()}" in ${document.path}. Its sections are: ${chunksOf(
              document,
            )
              .map((candidate) => candidate.heading)
              .join("; ")}.`,
          );
        }
        return `${source}\n\n## ${chunk.heading}\n\n${chunk.body}`.slice(
          0,
          MAX_SECTION_TEXT,
        );
      },
    }),
    tool({
      name: "grep",
      access: access,
      description: `Finds the lines that match a pattern, a case-insensitive regular expression, across the knowledge base or in one document, each with its path and heading. Call it for an exact word, figure or phrase, such as ${EXAMPLES.phrases.map(asPattern).join(" or ")}, that find may not rank first.`,
      input: z.object({
        pattern: z.string().min(1).max(100),
        path: z
          .string()
          .max(200)
          .default("")
          .describe(`A document such as "${EXAMPLES.document}", or "" for all`),
      }),
      async run({ pattern, path }) {
        const target = path.trim() || undefined;
        if (target !== undefined && !target.includes("/")) {
          throw notFound(target);
        }
        const { matches, truncated } = await grep(pattern, target, sections);
        if (matches.length === 0) return `No line matches ${pattern}.`;
        return [
          ...matches.map(
            (match) => `${match.path}#${match.heading}: ${match.line}`,
          ),
          ...(truncated
            ? ["(More lines match; narrow the pattern or give a path.)"]
            : []),
        ].join("\n");
      },
    }),
  ];
}
