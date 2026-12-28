import { MemorySaver } from "@langchain/langgraph";
import { describe, expect, test } from "vitest";
import { runClaude } from "@/lib/frameworks/claude";
import { runLangGraph } from "@/lib/frameworks/langgraph";
import { runOpenAI } from "@/lib/frameworks/openai";
import {
  readTopics,
  RESEARCH_MODEL,
  type ResearchResult,
} from "@/lib/frameworks/researcher";
import { aiModel } from "@/lib/routing";

// Runs the research agent (pnpm test:live) on each framework, on the
// refunds topic, on Haiku 5.5, for about half a cent a run. web_search
// searches the knowledge base, even with a Brave key, as the checks read the
// company's own refunds policy. The Claude Agent SDK runs Claude Code, which
// signs in as it does on this machine, without the model key the live config
// loads, so that run's usage comes out of the sign-in.

async function refunds() {
  const topic = (await readTopics()).find((entry) => entry.id === "refunds");
  if (!topic) throw new Error("The refunds topic is missing.");
  return topic;
}

function expectSourcedReport(result: ResearchResult) {
  console.log(
    `${result.framework}: ${(result.ms / 1000).toFixed(1)} s, ${result.toolCalls} tool calls, ${result.usage.inputTokens} tokens in, ${result.usage.outputTokens} out, $${result.dollars.toFixed(4)}, ${result.findings.length} findings\n${result.report}`,
  );
  expect(result.findings.length).toBeGreaterThan(0);
  // The report cites a source in brackets, and answers both parts of the
  // question: a support team lead approves $2,000, and the money takes 5 to
  // 10 business days to appear.
  expect(result.report).toMatch(/\[[^\]]+\]/);
  expect(result.report).toMatch(/team lead/i);
  expect(result.report).toMatch(/5\s*(to|-|–)\s*10 business days/);
  expect(result.dollars).toBeGreaterThan(0);
}

// The comparison runs one model on purpose, off the routing table.
const model = () => aiModel("anthropic", RESEARCH_MODEL);

// Given as undefined, the Brave key is off.
const tools = { braveKey: undefined };

describe("the research agent, live", () => {
  test("on LangGraph.js", async () => {
    const topic = await refunds();
    const result = await runLangGraph({
      model,
      checkpointer: new MemorySaver(),
      topic: topic.id,
      question: topic.question,
      threadId: `live-${Date.now()}`,
      tools,
    });
    expectSourcedReport(result);
  }, 300_000);

  test("on the Claude Agent SDK, with every tool call logged", async () => {
    const topic = await refunds();
    const result = await runClaude({
      topic: topic.id,
      question: topic.question,
      tools,
    });
    expectSourcedReport(result);
    console.log(
      `The SDK's own total: $${result.sdkDollars.toFixed(4)}, in ${result.turns} turns.`,
    );
    expect(result.log.map((entry) => entry.tool)).toContain("write_report");
    expect(result.toolCalls).toBe(result.log.length);
  }, 300_000);

  test("on the OpenAI Agents SDK, handing off to the Writer", async () => {
    const topic = await refunds();
    const result = await runOpenAI({
      topic: topic.id,
      question: topic.question,
      model: model(),
      tools,
    });
    expectSourcedReport(result);
    expect(result.lastAgent).toBe("Writer");
  }, 300_000);
});
