import { z } from "zod";
import { permits, type Role } from "@/lib/auth-model";
import { asOf, cached } from "@/lib/cache";
import { PAGE_SOURCE } from "@/lib/cache-model";
import { calculate } from "@/lib/calculator";
import { config } from "@/lib/config";
import { githubConnect, githubEnabled } from "@/lib/github";
import { customerSections, knowledgeTools } from "@/lib/knowledge-tools";
import { saveNote } from "@/lib/notes";
import { findContact } from "@/lib/contact-tools";
import { type Confirm, ticketTools } from "@/lib/ticket-tools";
import { tool, type Tool } from "@/lib/tool";
import { settings } from "@/lib/settings";
import { readPage, searchWeb } from "@/lib/web";

// WorkBot's tools: the calculator, page reading, notes and web search, and the
// knowledge base's tools (src/lib/knowledge-tools.ts), in 2 sets by who is
// asking.

const calculator = tool({
  name: "calculator",
  access: "public",
  description:
    "Evaluates an arithmetic expression exactly. Call it for any calculation, even a simple one, instead of working it out yourself. It takes numbers, + - * / % ^ and parentheses, such as (1200 - 150) * 0.2.",
  input: z.object({
    expression: z.string().describe("The expression, such as 1234 * 5678"),
  }),
  async run({ expression }) {
    return String(calculate(expression));
  },
});

const pageSchema = z.object({
  url: z.string(),
  title: z.string(),
  text: z.string(),
});

const readUrl = tool({
  name: "read_url",
  access: "public",
  description:
    "Fetches a web page and returns its title and text, up to 8,000 characters, after the time WorkBot read it, as it keeps a page for an hour. Call it to read a page before you rely on what it says, when you have its URL from the person or from web_search, and say when the page was read when you answer from it. It can't read pages on private networks.",
  input: z.object({
    url: z.string().describe("An http or https URL"),
  }),
  async run({ url }) {
    const { value: page, fetchedAt } = await cached(
      `${PAGE_SOURCE}:${url}`,
      // How long read_url keeps a page for the tenant that read it, and
      // serves it stale for as long again while it reads it anew
      // (src/lib/cache.ts), from the settings (src/lib/settings.ts).
      settings().pageCacheMinutes * 60_000,
      () => readPage(url),
      pageSchema,
    );
    const heading = page.title ? `# ${page.title}\n` : "";
    return `${asOf(fetchedAt)}:\n${heading}${page.url}\n\n${page.text}`;
  },
});

const saveNoteTool = tool({
  name: "save_note",
  access: "agent",
  description:
    "Saves a note in WorkBot's database for later. Call it when the person asks you to remember, note or keep something, with the full text to keep in body.",
  input: z.object({
    title: z.string().describe("A short title, or an empty string"),
    body: z.string().describe("The text to keep, up to 4,000 characters"),
  }),
  async run(input) {
    const saved = await saveNote(input);
    return `Saved note ${saved.id}${saved.title ? ` "${saved.title}"` : ""}.`;
  },
});

function webSearch(key: string): Tool {
  return tool({
    name: "web_search",
    access: "viewer",
    description:
      "Searches the web and returns up to 5 results, each with a title, a URL and a snippet. Call it for public information that the conversation and the company's documents don't give you, then read_url the best result before you answer from it.",
    input: z.object({
      query: z.string().describe("What to search for, in a few words"),
    }),
    async run({ query }) {
      const results = await searchWeb(query, { key });
      if (results.length === 0) {
        return `No results for "${query}". Try fewer or broader words.`;
      }
      return results
        .map((result, index) =>
          [`${index + 1}. ${result.title}`, result.url, result.snippet].join(
            "\n",
          ),
        )
        .join("\n\n");
    },
  });
}

// The tools for the company's own people, in the terminal and the agents:
// the knowledge base over every section, the calculator, page reading, notes,
// web search when a Brave Search key is configured, and the ticketing
// system's 3 tools when one is configured (src/lib/ticket-tools.ts), whose
// writes ask the person through confirm first, and make none without it.
export function employeeTools(
  braveKey = config.braveSearchKey,
  options: { confirm?: Confirm } = {},
): Tool[] {
  return [
    ...knowledgeTools(),
    calculator,
    readUrl,
    saveNoteTool,
    findContact,
    ...(braveKey ? [webSearch(braveKey)] : []),
    ...(githubEnabled()
      ? ticketTools(githubConnect, {
          confirm: options.confirm,
          read: () => githubConnect({ readOnly: true }),
        })
      : []),
  ];
}

// The tools for the public web chat, which anyone can reach until sign-in
// arrives: the knowledge base over the customer sections, the calculator and
// page reading, and no notes or web search. An agent's tools are kept to what
// its task needs.
export function customerTools(): Tool[] {
  return [...knowledgeTools(customerSections), calculator, readUrl];
}

// The tools a caller's role reaches: the public's set, the documents
// customers may read, the calculator and public pages, or each employee
// tool the role reaches. Each tool checks the role again when it runs.
export function toolsFor(
  role: Role,
  options: { confirm?: Confirm } = {},
): Tool[] {
  if (role === "public") return customerTools();
  return employeeTools(undefined, options).filter((entry) =>
    permits(role, entry.access),
  );
}

// Page reading, and web search when a Brave Search key is configured, for an
// agent that adds them to tools of its own.
export function webTools(braveKey = config.braveSearchKey): Tool[] {
  return [readUrl, ...(braveKey ? [webSearch(braveKey)] : [])];
}
