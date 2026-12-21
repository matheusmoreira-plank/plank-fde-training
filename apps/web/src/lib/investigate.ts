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
import { knowledgeTools } from "@/lib/knowledge-tools";
import { tool, type Tool } from "@/lib/tool";
import { webTools } from "@/lib/tools";

// WorkBot's first agent: it takes a question from a ticket and works on it
// alone, on the loop in src/lib/agent.ts. It searches the knowledge base (the
// company's policies), reads what it finds, saves each fact with its source,
// and ends with one report.

export const INVESTIGATE_PROMPT = `You investigate questions from tickets for the company's operations and support teams. You work alone, one step at a time, until you can answer with a source for every fact.

How to work:
1. Find the sections that could answer it with find, in the question's words. The knowledge base holds the company's policies, manuals, IT guides, customer FAQs and people guides.
2. Read each section that looks right with cat, by the path find gave. Use ls to see a document's other sections, and grep for an exact figure or phrase. An answer can span more than one document, and a section can point to another, such as "see policies/customer-refunds": read that one too.
3. Use web_search and read_url only for what the knowledge base doesn't cover, and only when you have them.
4. Save each fact the report will use with save_finding, with its source: the section's path, such as policies/customer-refunds#Refund approval limits, or the page's URL.
5. End with write_report, once.

Before each tool call, write one sentence on what you're about to do and why, such as "I'll find the sections on who approves refunds."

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

// The agent's tools, built for one run: save_finding keeps that run's own
// list, while the registry's tools are shared between runs.
function investigationTools(
  findings: Finding[],
  braveKey: string | undefined,
): Tool[] {
  return [
    ...knowledgeTools(),
    ...webTools(braveKey),
    tool({
      name: "save_finding",
      description:
        "Saves one fact the report will use, in a sentence, with its source: the section's path, such as policies/customer-refunds#Refund approval limits, or a page's URL. Save each fact before you write the report.",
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
