import type { LanguageModel } from "ai";
import { z } from "zod";
import {
  type AgentEvents,
  type AgentLimits,
  type AgentRun,
  runAgent,
  type StopReason,
} from "@/lib/agent";
import { config } from "@/lib/config";
import { readPolicies, searchPolicies } from "@/lib/policies";
import { tool, type Tool, workbotTools } from "@/lib/tools";

// WorkBot's first agent: it takes a question from a ticket and works on it
// alone, on the loop in src/lib/agent.ts. It searches the knowledge base (the
// company's policies), reads what it finds, saves each fact with its source,
// and ends with one report.

export const INVESTIGATE_PROMPT = `You investigate questions from tickets for the company's operations and support teams. You work alone, one step at a time, until you can answer with a source for every fact.

How to work:
1. Search the knowledge base first, with the question's key words. It holds the company's policies.
2. Read in full, with read_policy, each policy that could answer the question.
3. Use web_search and read_url only for what the policies don't cover, and only when you have them.
4. Save each fact the report will use with save_finding, with its source: the policy's path, such as content/policies/customer-refunds.md, or the page's URL.
5. End with write_report, once.

Before each tool call, write one sentence on what you're about to do and why, such as "I'll search the knowledge base for who approves refunds."

Never guess. Every figure, limit, name and deadline in the report comes from a saved finding. When the sources don't answer the question, the report says so and names the team that owns the topic.

The report: the answer in one to three sentences, then the facts behind it as a numbered list, each with its source. Plain text, no tables.`;

export type Finding = { text: string; source: string };

export type Investigation = {
  // The report, or, for a run cut off first, why it stopped and the
  // findings saved by then.
  report: string;
  findings: Finding[];
  stopped: StopReason;
  run: AgentRun;
};

export type InvestigateOptions = {
  model: LanguageModel;
  limits?: Partial<AgentLimits>;
  on?: AgentEvents;
  // With a Brave Search key, the agent can also search the web and read
  // pages, as the chat can.
  braveKey?: string;
};

// The most matches a search hands back, and lines per match.
const MAX_MATCHES = 5;
const MAX_LINES = 6;

// The agent's tools, built for one run: save_finding keeps that run's own
// list, while the registry's tools are shared between runs.
function investigationTools(
  findings: Finding[],
  braveKey: string | undefined,
): Tool[] {
  const web = braveKey
    ? workbotTools(braveKey).filter(
        (entry) => entry.name === "web_search" || entry.name === "read_url",
      )
    : [];
  return [
    tool({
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
    }),
    tool({
      name: "read_policy",
      description:
        "Reads one policy in full, by the slug search_knowledge_base gave, such as customer-refunds. Read a policy before you rely on it.",
      input: z.object({ slug: z.string().min(1).max(100) }),
      async run({ slug }) {
        const policy = (await readPolicies()).find(
          (entry) => entry.slug === slug,
        );
        if (!policy) {
          throw new Error(
            `There is no policy "${slug}". Search the knowledge base for its slug.`,
          );
        }
        return `${policy.title} (content/policies/${policy.slug}.md, owned by ${policy.owner}, updated ${policy.updated})\n\n${policy.body}`;
      },
    }),
    ...web,
    tool({
      name: "save_finding",
      description:
        "Saves one fact the report will use, in a sentence, with its source: a policy's path, such as content/policies/customer-refunds.md, or a page's URL. Save each fact before you write the report.",
      input: z.object({
        text: z.string().min(1).max(500),
        source: z.string().min(1).max(300),
      }),
      async run(finding) {
        findings.push(finding);
        return `Saved finding ${findings.length}.`;
      },
    }),
    tool({
      name: "write_report",
      description:
        "Ends the investigation with the report: the answer in one to three sentences, then the facts behind it as a numbered list, each with its source. Call it once, last.",
      input: z.object({ report: z.string().min(1).max(8_000) }),
      async run({ report }) {
        return report;
      },
    }),
  ];
}

function listFindings(findings: readonly Finding[]): string {
  return findings
    .map(
      (finding, index) => `${index + 1}. ${finding.text} (${finding.source})`,
    )
    .join("\n");
}

export async function investigate(
  question: string,
  options: InvestigateOptions,
): Promise<Investigation> {
  const findings: Finding[] = [];
  const run = await runAgent({
    model: options.model,
    system: INVESTIGATE_PROMPT,
    task: `The question from the ticket: ${question}`,
    tools: investigationTools(
      findings,
      options.braveKey ?? config.braveSearchKey,
    ),
    done: "write_report",
    limits: options.limits,
    on: options.on,
  });

  // A report through write_report and a plain text answer end the same way.
  // A run a limit cut off first is still useful: it returns what it found.
  let report = run.done?.result ?? run.text;
  if (run.stopped !== "answered" || !report) {
    report = [
      `The investigation stopped (${run.stopped}) before a report was written.`,
      findings.length > 0
        ? `Findings so far:\n${listFindings(findings)}`
        : "It saved no findings.",
    ].join("\n\n");
  }
  return { report, findings, stopped: run.stopped, run };
}
