import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { customer, phrase, teamLabel } from "@/lib/customer";
import { costOf } from "@/lib/providers";
import type { Finding } from "@/lib/frameworks/tools";

// The research agent all 3 frameworks run (src/lib/frameworks/): the same
// instructions, model, step limit and result, so the frameworks differ only
// in how they run the loop. It is the Day 11 investigation agent's job:
// research a question, save each fact with its source, and write one report.

export const FRAMEWORKS = ["langgraph", "claude", "openai"] as const;
export type Framework = (typeof FRAMEWORKS)[number];

// The small model, for every framework, so the dollars and tokens compare
// like with like.
export const RESEARCH_MODEL = "claude-haiku-5-5";

// The most model calls a run may make, whatever the framework spends them on.
export const MAX_STEPS = 20;

// The teams the research answers for, from the customer's configuration
// (content/customer.json), such as "Operations and Support".
const ASKING = phrase(
  customer.handles.research.map((id) => teamLabel(customer, id)),
);

export const RESEARCH_INSTRUCTIONS = `You research a question for the company's ${ASKING} teams, and write one report that answers it.

1. Search for each part of the question with web_search, and read the results that look right with read_url. A search result is only a preview, so read a document before you rely on it.
2. Save each fact that helps answer the question with save_finding, as soon as you have read it: one fact per call, in your own words, with its figures, limits and deadlines exactly as the source gives them, and the source's title.
3. When the findings answer the question, or the sources don't hold any more, write the report with write_report: a few short paragraphs that answer the question from the findings only, each fact followed by its [source]. Say plainly what the sources don't cover.

Use only what you read in the sources. Stop when the report is written.`;

export type Usage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

export const NO_USAGE: Usage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

export function addUsage(a: Usage, b: Partial<Usage>): Usage {
  return {
    inputTokens: a.inputTokens + (b.inputTokens ?? 0),
    outputTokens: a.outputTokens + (b.outputTokens ?? 0),
    cacheReadTokens: a.cacheReadTokens + (b.cacheReadTokens ?? 0),
    cacheWriteTokens: a.cacheWriteTokens + (b.cacheWriteTokens ?? 0),
  };
}

// A run's usage and dollars, added up one model call at a time. A call's
// price depends on its own prompt's length, as a long prompt costs more per
// token, so a run's summed usage can't be priced as if it were one call. One
// meter for every framework, at the prices in src/lib/providers.ts, so the
// dollars column compares like with like.
export class Meter {
  usage: Usage = NO_USAGE;
  dollars = 0;
  calls = 0;

  constructor(private readonly model = RESEARCH_MODEL) {}

  // A call, at its own model's prices when it ran on another model, as when
  // Claude Code falls back from a refusal.
  add(call: Partial<Usage>, model = this.model): void {
    const usage = addUsage(NO_USAGE, call);
    this.usage = addUsage(this.usage, usage);
    this.dollars += costOf(model, usage);
    this.calls += 1;
  }
}

// What every framework's run returns.
export type ResearchResult = {
  framework: Framework;
  topic: string;
  report: string | undefined;
  findings: Finding[];
  toolCalls: number;
  usage: Usage;
  dollars: number;
  ms: number;
};

// The 5 questions all 3 frameworks run on, each one the knowledge base can
// answer, and each within the research desk's remit (src/lib/frameworks/openai.ts).
export const topicSchema = z.object({
  // A run's name is its topic's id and the time, which names its report's
  // file, so it stays short.
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  question: z.string().min(10),
});
export type Topic = z.infer<typeof topicSchema>;

const TOPICS_FILE = path.join(process.cwd(), "content", "eval", "topics.json");

export async function readTopics(): Promise<Topic[]> {
  const topics = z
    .array(topicSchema)
    .min(1)
    .parse(JSON.parse(await readFile(TOPICS_FILE, "utf8")));
  const ids = topics.map((topic) => topic.id);
  const repeated = ids.find((id, index) => ids.indexOf(id) !== index);
  if (repeated !== undefined) {
    throw new Error(`content/eval/topics.json repeats the id "${repeated}".`);
  }
  return topics;
}
