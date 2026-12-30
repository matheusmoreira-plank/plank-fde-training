import { z } from "zod";
import { config } from "@/lib/config";
import { voyageEmbedder, type Embedder } from "@/lib/embeddings";
import { find, getDocument } from "@/lib/knowledge";
import { tool, type Tool } from "@/lib/tool";
import { readPage, searchWeb } from "@/lib/web";

// The research agent's 4 tools, built once and shared by the 3 frameworks
// (src/lib/frameworks/), so the frameworks differ only in the machinery
// around the same agent: web_search, read_url, save_finding and
// write_report. What the agent finds and writes goes to a Notebook the run
// owns, which each framework's own state reads from.

// A document in the knowledge base, as web_search gives it and read_url
// reads it: knowledge://section/slug, such as knowledge://faq/a-slug.
export const KNOWLEDGE_SCHEME = "knowledge://";

// A page or document is cut to this many characters, so one read can't fill
// the model's context.
const MAX_TEXT = 8_000;

export type Finding = { text: string; source: string };

export class Notebook {
  readonly findings: Finding[] = [];
  report: string | undefined;

  // A finding with the same text and source as a saved one isn't saved
  // again: the model sometimes repeats itself.
  save(finding: Finding): number {
    const key = (entry: Finding) =>
      `${entry.text.trim().toLowerCase()}\n${entry.source.trim().toLowerCase()}`;
    const existing = this.findings.findIndex(
      (entry) => key(entry) === key(finding),
    );
    if (existing !== -1) return -(existing + 1);
    this.findings.push({
      text: finding.text.trim(),
      source: finding.source.trim(),
    });
    return this.findings.length;
  }
}

export type ResearchToolsOptions = {
  // With a Brave Search key, web_search searches the web; without one, it
  // searches WorkBot's knowledge base. Each falls back to the configured
  // key when left out, and is off when given as undefined.
  braveKey?: string;
  embedder?: Embedder;
};

export function knowledgeAddress(documentPath: string): string {
  return `${KNOWLEDGE_SCHEME}${documentPath}`;
}

function cut(text: string): string {
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;
}

export function researchTools(
  notebook: Notebook,
  options: ResearchToolsOptions = {},
): Tool[] {
  // An option given as undefined turns that service off, as the offline
  // tests need; only an option left out falls back to the configured one.
  const braveKey = Object.hasOwn(options, "braveKey")
    ? options.braveKey
    : config.braveSearchKey;
  const embedder = Object.hasOwn(options, "embedder")
    ? options.embedder
    : voyageEmbedder();
  return [
    tool({
      name: "web_search",
      access: "viewer",
      description: braveKey
        ? "Searches the web and returns up to 5 results, each with a title, a URL and a snippet. Call it first for each part of the question, then read_url the results that look right: a snippet is only a preview."
        : "Searches the company's knowledge base and returns up to 5 documents, each with its title, its address (knowledge://section/slug) and the start of the matching section. Call it first for each part of the question, then read_url the addresses that look right: the excerpt is only a preview.",
      input: z.object({
        query: z.string().min(1).max(300).describe("What to search for"),
      }),
      async run({ query }) {
        if (braveKey) {
          const results = await searchWeb(query, { key: braveKey });
          if (results.length === 0) return `No results for "${query}".`;
          return results
            .map(
              (result) => `${result.title}\n${result.url}\n${result.snippet}`,
            )
            .join("\n\n");
        }
        const { hits } = await find(query, embedder, undefined, 10);
        // One result per document: its best section.
        const documents = new Map<string, (typeof hits)[number]>();
        for (const hit of hits) {
          const documentPath = hit.path.split("#")[0];
          if (!documents.has(documentPath)) documents.set(documentPath, hit);
        }
        if (documents.size === 0) {
          return `Nothing in the knowledge base matched "${query}". Try other words.`;
        }
        return [...documents]
          .slice(0, 5)
          .map(
            ([documentPath, hit]) =>
              `${hit.title}\n${knowledgeAddress(documentPath)}\n${hit.heading}: ${hit.excerpt}`,
          )
          .join("\n\n");
      },
    }),
    tool({
      name: "read_url",
      access: "viewer",
      description:
        "Reads a page or a knowledge base document and returns its title and text, up to 8,000 characters. Call it on an address from web_search before you rely on what it says. A knowledge base document's address is knowledge://section/slug.",
      input: z.object({
        url: z
          .string()
          .min(1)
          .describe("An http or https URL, or a knowledge:// address"),
      }),
      async run({ url }) {
        if (url.startsWith(KNOWLEDGE_SCHEME)) {
          const documentPath = url.slice(KNOWLEDGE_SCHEME.length).split("#")[0];
          const document = await getDocument(documentPath);
          if (!document) {
            throw new Error(
              `There is no document at ${url}. Use an address web_search gave.`,
            );
          }
          return cut(`# ${document.title}\n${url}\n\n${document.body}`);
        }
        // Read anew each time, not through WorkBot's page cache
        // (src/lib/cache.ts): the 3 frameworks run one after another, and
        // a cache would hand the later ones the pages the first fetched,
        // so their times and tool results would differ by their order.
        const page = await readPage(url);
        const heading = page.title ? `# ${page.title}\n` : "";
        return cut(`${heading}${page.url}\n\n${page.text}`);
      },
    }),
    tool({
      name: "save_finding",
      access: "viewer",
      description:
        "Saves one fact that helps answer the question, with its source: the title of the page or document it came from. Call it for each fact as soon as you have read it, in your own words, with its figures exactly as the source gives them.",
      input: z.object({
        text: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .describe("The fact, in one sentence"),
        source: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .describe("The title of the page or document it came from"),
      }),
      async run(finding) {
        const number = notebook.save(finding);
        return number < 0
          ? `Already saved as finding ${-number}.`
          : `Saved finding ${number}.`;
      },
    }),
    tool({
      name: "write_report",
      access: "viewer",
      description:
        "Writes the final report, which answers the question from the saved findings only, citing each fact's source in brackets. Call it once, at the end, after you have saved the findings.",
      input: z.object({
        report: z
          .string()
          .trim()
          .min(1)
          .max(8_000)
          .describe("The report, in Markdown, with each fact's [source]"),
      }),
      async run({ report }) {
        if (notebook.findings.length === 0) {
          throw new Error(
            "There are no findings yet. Save the facts with save_finding first.",
          );
        }
        // The first report saved stands, so a second call in the same turn
        // can't replace one a framework has already taken as the run's.
        if (notebook.report !== undefined) {
          throw new Error("The report is already written.");
        }
        notebook.report = report.trim();
        return "Report saved.";
      },
    }),
  ];
}
