import { z } from "zod";
import { readPolicies, searchPolicies } from "@/lib/policies";
import { tool } from "@/lib/tools";

// The knowledge base's tools: the company's policies, searched and read. The
// investigation agent (src/lib/investigate.ts) runs them on its own loop, and
// the reply pipeline (src/lib/explainer.ts) serves them to the Claude Agent
// SDK.

// The most matches a search hands back, and lines per match.
const MAX_MATCHES = 5;
const MAX_LINES = 6;

export const searchKnowledgeBase = tool({
  name: "search_knowledge_base",
  description:
    "Searches the company's policies for words and returns the policies that mention them, best first, with each one's slug and matching lines. Call it first, with the question's key words, such as refund approve support agent.",
  input: z.object({ query: z.string().min(1).max(200) }),
  async run({ query }) {
    const matches = await searchPolicies(query, await readPolicies());
    if (matches.length === 0) {
      return "No policy mentions those words. Try other words, or say the knowledge base doesn't cover it.";
    }
    return matches
      .slice(0, MAX_MATCHES)
      .map((match) =>
        [
          `${match.slug}: ${match.title} (${match.score})`,
          ...match.lines.slice(0, MAX_LINES).map((line) => `  ${line}`),
        ].join("\n"),
      )
      .join("\n\n");
  },
});

export const readPolicy = tool({
  name: "read_policy",
  description:
    "Reads one policy in full, by the slug search_knowledge_base gave, such as customer-refunds. Read a policy before you rely on it.",
  input: z.object({ slug: z.string().min(1).max(100) }),
  async run({ slug }) {
    const policy = (await readPolicies()).find((entry) => entry.slug === slug);
    if (!policy) {
      throw new Error(
        `There is no policy "${slug}". Search the knowledge base for its slug.`,
      );
    }
    return `${policy.title} (content/knowledge/policies/${policy.slug}.md, owned by ${policy.owner}, updated ${policy.updated})\n\n${policy.body}`;
  },
});

export const knowledgeTools = [searchKnowledgeBase, readPolicy];
