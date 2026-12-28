import type { HookInput } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, test } from "vitest";
import { type QueryRun, runClaude } from "@/lib/frameworks/claude";
import { RESEARCH_INSTRUCTIONS } from "@/lib/frameworks/researcher";

type Params = Parameters<QueryRun>[0];

const hookOptions = { signal: new AbortController().signal };

function before(toolName: string, toolInput: object): HookInput {
  return {
    session_id: "s1",
    transcript_path: "/tmp/t.jsonl",
    cwd: "/tmp",
    hook_event_name: "PreToolUse",
    tool_name: toolName,
    tool_input: toolInput,
    tool_use_id: "use-1",
  };
}

const callUsage = {
  input_tokens: 100,
  output_tokens: 50,
  cache_read_input_tokens: 900,
  cache_creation_input_tokens: 0,
};

// A scripted run in place of the SDK's query: it fires the PreToolUse hooks
// for 2 calls, as the SDK would before each, then yields 2 API responses,
// the first streamed as 2 messages with one id, and the result.
function scripted(result: Record<string, unknown>) {
  const seen: Params[] = [];
  const run = ((params: Params) => {
    seen.push(params);
    async function* messages() {
      const calls: [string, object][] = [
        ["mcp__research__web_search", { query: "refund approval" }],
        ["mcp__research__save_finding", { text: "A fact.", source: "Refunds" }],
      ];
      for (const [name, input] of calls) {
        for (const matcher of params.options?.hooks?.PreToolUse ?? []) {
          for (const hook of matcher.hooks) {
            await hook(before(name, input), "use-1", hookOptions);
          }
        }
      }
      for (const id of ["msg-1", "msg-1", "msg-2"]) {
        yield {
          type: "assistant",
          parent_tool_use_id: null,
          message: { id, content: [], usage: callUsage },
        };
      }
      yield { type: "result", ...result };
    }
    return messages();
  }) as unknown as QueryRun;
  return { run, seen };
}

// The result's usage, whose output count is the run's; the streamed
// messages carry only the first few output tokens of each response.
const resultUsage = {
  input_tokens: 200,
  output_tokens: 400,
  cache_read_input_tokens: 1_800,
  cache_creation_input_tokens: 0,
};

const success = {
  subtype: "success",
  is_error: false,
  result: "Done.",
  num_turns: 2,
  total_cost_usd: 0.0021,
  usage: resultUsage,
};

const tools = { braveKey: undefined, embedder: undefined };

describe("the Claude Agent SDK research agent", () => {
  test("offers only the 4 tools, within 20 turns, on the research prompt", async () => {
    const { run, seen } = scripted(success);
    await runClaude({
      topic: "refunds",
      question: "Who can approve a customer refund?",
      tools,
      run,
    });
    const options = seen[0].options;
    expect(seen[0].prompt).toBe("Who can approve a customer refund?");
    expect(options?.systemPrompt).toBe(RESEARCH_INSTRUCTIONS);
    // No built-in tool, and only the server's 4 allowed.
    expect(options?.tools).toEqual([]);
    expect(options?.allowedTools).toEqual([
      "mcp__research__web_search",
      "mcp__research__read_url",
      "mcp__research__save_finding",
      "mcp__research__write_report",
    ]);
    expect(options?.permissionMode).toBe("dontAsk");
    expect(options?.maxTurns).toBe(20);
    expect(options?.model).toBe("claude-haiku-5-5");
    expect(Object.keys(options?.mcpServers ?? {})).toEqual(["research"]);
  });

  test("logs and counts each tool call, and counts each API call once", async () => {
    const { run } = scripted(success);
    const seenCalls: string[] = [];
    const result = await runClaude({
      topic: "refunds",
      question: "Who can approve a customer refund?",
      tools,
      run,
      onToolCall: (entry) => seenCalls.push(entry.tool),
    });
    expect(result.log.map((entry) => entry.tool)).toEqual([
      "web_search",
      "save_finding",
    ]);
    expect(seenCalls).toEqual(["web_search", "save_finding"]);
    expect(result.log[0].input).toEqual({ query: "refund approval" });
    expect(result.toolCalls).toBe(2);
    // 2 API calls, msg-1 streamed twice: input counts the cached tokens, and
    // the output is the result's.
    expect(result.usage).toEqual({
      inputTokens: 2_000,
      outputTokens: 400,
      cacheReadTokens: 1_800,
      cacheWriteTokens: 0,
    });
    expect(result.sdkDollars).toBe(0.0021);
    expect(result.turns).toBe(2);
  });

  test("ends at the turn limit with what the notebook holds", async () => {
    const { run } = scripted({
      subtype: "error_max_turns",
      is_error: true,
      errors: [],
      num_turns: 20,
      total_cost_usd: 0.01,
      usage: resultUsage,
    });
    const result = await runClaude({
      topic: "refunds",
      question: "Who can approve a customer refund?",
      tools,
      run,
    });
    expect(result.report).toBeUndefined();
    expect(result.turns).toBe(20);
  });

  test("throws on any other failure", async () => {
    const { run } = scripted({
      subtype: "error_during_execution",
      is_error: true,
      errors: ["The API is down."],
      num_turns: 1,
      total_cost_usd: 0,
      usage: resultUsage,
    });
    await expect(
      runClaude({
        topic: "refunds",
        question: "Who can approve a customer refund?",
        tools,
        run,
      }),
    ).rejects.toThrow("The API is down.");
  });
});
