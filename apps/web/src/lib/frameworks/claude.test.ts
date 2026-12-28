import type { HookInput } from "@anthropic-ai/claude-agent-sdk";
import { beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import { type QueryRun, runClaude } from "@/lib/frameworks/claude";
import { RESEARCH_INSTRUCTIONS } from "@/lib/frameworks/researcher";
import { TENANTS } from "@/lib/trace-model";
import { withTrace } from "@/lib/tracing";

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

// 2 API calls as the stream reports them: the usage each starts with, and
// its final output count. The second's prompt is past Haiku's 100,000
// tokens, where every token of that call costs 5 times as much.
const responses = [
  {
    id: "msg-1",
    start: {
      input_tokens: 100,
      output_tokens: 1,
      cache_read_input_tokens: 900,
      cache_creation_input_tokens: 0,
    },
    output: 50,
  },
  {
    id: "msg-2",
    start: {
      input_tokens: 150_000,
      output_tokens: 1,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
    },
    output: 300,
    // A count the delta revises, which replaces the start's.
    revised: { cache_read_input_tokens: 100 },
  },
];

// A scripted run in place of the SDK's query: it fires the PreToolUse hooks
// for 2 calls, as the SDK would before each, then streams the 2 responses,
// each with its events and its blocks as 2 assistant messages that share
// its id and its starting usage, and the result.
type Response = {
  id: string;
  start: (typeof responses)[number]["start"];
  output: number;
  revised?: { cache_read_input_tokens: number };
  stopReason?: string;
};

function scripted(
  result: Record<string, unknown>,
  script: Response[] = responses,
  // Events the SDK sends before the responses, such as a retry's.
  first: object[] = [],
) {
  const seen: Params[] = [];
  const run = ((params: Params) => {
    seen.push(params);
    async function* messages() {
      const calls: [string, object][] = [
        ["mcp__research__web_search", { query: "refund approval" }],
        ["mcp__research__save_finding", { text: "A fact.", source: "Refunds" }],
      ];
      yield* first;
      for (const [name, input] of calls) {
        for (const matcher of params.options?.hooks?.PreToolUse ?? []) {
          for (const hook of matcher.hooks) {
            await hook(before(name, input), "use-1", hookOptions);
          }
        }
      }
      for (const { id, start, output, revised, stopReason } of script) {
        // The SDK gives each call's time to first token on its start.
        yield {
          type: "stream_event",
          parent_tool_use_id: null,
          ttft_ms: 700,
          event: { type: "message_start", message: { id, usage: start } },
        };
        for (let block = 0; block < 2; block += 1) {
          yield {
            type: "assistant",
            parent_tool_use_id: null,
            message: { id, content: [], usage: start },
          };
        }
        yield {
          type: "stream_event",
          parent_tool_use_id: null,
          event: {
            type: "message_delta",
            delta: { stop_reason: stopReason ?? "tool_use" },
            usage: { output_tokens: output, ...revised },
          },
        };
        yield {
          type: "stream_event",
          parent_tool_use_id: null,
          event: { type: "message_stop" },
        };
      }
      yield { type: "result", ...result };
    }
    return messages();
  }) as unknown as QueryRun;
  return { run, seen };
}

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
    expect(options?.includePartialMessages).toBe(true);
    expect(options?.model).toBe("claude-haiku-5-5");
    expect(Object.keys(options?.mcpServers ?? {})).toEqual(["research"]);
    expect(options?.strictMcpConfig).toBe(true);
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
    // Each call counted once, its input with its cached tokens and its
    // output from its last event, not the assistant messages' first tokens.
    expect(result.usage).toEqual({
      inputTokens: 151_100,
      outputTokens: 350,
      cacheReadTokens: 1_000,
      cacheWriteTokens: 0,
    });
    // Each call at its own rates: the first's 50 output tokens at $0.50 a
    // million, the second's 150,000 in and 300 out at the long rates.
    expect(result.dollars).toBeCloseTo(
      (100 * 0.1 +
        900 * 0.01 +
        50 * 0.5 +
        150_000 * 0.5 +
        100 * 0.05 +
        300 * 2.5) /
        1_000_000,
      8,
    );
    expect(result.sdkDollars).toBe(0.0021);
    expect(result.turns).toBe(2);
  });

  test("adds what the SDK counted beyond the stream", async () => {
    // The SDK's totals: the 2 streamed calls, plus a side call of Claude
    // Code's own, 1,214 tokens in and 18 out.
    const { run } = scripted({
      ...success,
      modelUsage: {
        "claude-haiku-5-5": {
          inputTokens: 100 + 150_000 + 1_214,
          outputTokens: 50 + 300 + 18,
          cacheReadInputTokens: 900 + 100,
          cacheCreationInputTokens: 0,
        },
      },
    });
    const result = await runClaude({
      topic: "refunds",
      question: "Who can approve a customer refund?",
      tools,
      run,
    });
    expect(result.usage).toEqual({
      inputTokens: 151_100 + 1_214,
      outputTokens: 350 + 18,
      cacheReadTokens: 1_000,
      cacheWriteTokens: 0,
    });
    // The streamed calls at their own rates, the rest as one short call.
    expect(result.dollars).toBeCloseTo(
      (100 * 0.1 +
        900 * 0.01 +
        50 * 0.5 +
        150_000 * 0.5 +
        100 * 0.05 +
        300 * 2.5 +
        1_214 * 0.1 +
        18 * 0.5) /
        1_000_000,
      8,
    );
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

  describe("traces", () => {
    const traced = { tenant: TENANTS.terminal, name: "frameworks/claude" };

    async function traces() {
      return query(
        `select tenant, name, model, input, output, cached, ms is not null as timed,
           ok, error
         from traces order by seq`,
      );
    }

    beforeEach(async () => {
      await query("delete from traces");
    });

    test("records each API call in the run's trace context", async () => {
      const { run } = scripted(success);
      await withTrace(traced, () =>
        runClaude({
          topic: "refunds",
          question: "Who can approve a customer refund?",
          tools,
          run,
        }),
      );
      const row = { ...traced, model: "claude-haiku-5-5", timed: true };
      // Each call's time counts its time to first token.
      const times = await query("select ms from traces order by seq");
      expect(times.every((time) => Number(time.ms) >= 700)).toBe(true);
      expect(await traces()).toEqual([
        {
          ...row,
          input: 1_000,
          output: 50,
          cached: 900,
          ok: true,
          error: null,
        },
        {
          ...row,
          input: 150_100,
          output: 300,
          cached: 100,
          ok: true,
          error: null,
        },
      ]);
    });

    test("records a failed run's calls, and nothing outside a trace", async () => {
      const failed = {
        subtype: "error_during_execution",
        is_error: true,
        errors: ["The API is down."],
        num_turns: 1,
        total_cost_usd: 0,
        usage: resultUsage,
      };
      const options = {
        topic: "refunds",
        question: "Who can approve a customer refund?",
        tools,
      };
      await expect(
        withTrace(traced, () =>
          runClaude({ ...options, run: scripted(failed).run }),
        ),
      ).rejects.toThrow("The API is down.");
      // The 2 calls that were made, and no row for the run's failure, which
      // no call holds.
      const rows = await traces();
      expect(rows.map((row) => row.ok)).toEqual([true, true]);

      await query("delete from traces");
      await runClaude({ ...options, run: scripted(success).run });
      expect(await traces()).toEqual([]);
    });

    test("counts a response that came whole, without a stream", async () => {
      const whole = {
        type: "assistant",
        parent_tool_use_id: null,
        message: {
          id: "msg-0",
          content: [],
          stop_reason: "tool_use",
          usage: { input_tokens: 500, output_tokens: 80 },
        },
      };
      const { run } = scripted(success, responses, [whole]);
      const result = await withTrace(traced, () =>
        runClaude({
          topic: "refunds",
          question: "Who can approve a customer refund?",
          tools,
          run,
        }),
      );
      expect(result.usage.inputTokens).toBe(500 + 1_000 + 150_100);
      expect(result.usage.outputTokens).toBe(80 + 50 + 300);
      const rows = await traces();
      // Its row has no time, as nothing marked when it was sent.
      expect(rows.map((row) => [row.input, row.timed])).toEqual([
        [500, false],
        [1_000, true],
        [150_100, true],
      ]);
    });

    test("records the SDK's error message as the run's failed call", async () => {
      const failedRun = {
        subtype: "error_during_execution",
        is_error: true,
        errors: ["Rate limited."],
        num_turns: 1,
        total_cost_usd: 0,
        usage: resultUsage,
      };
      const error = {
        type: "assistant",
        parent_tool_use_id: null,
        error: "rate_limit",
        message: {
          id: "error-1",
          content: [],
          stop_reason: "stop_sequence",
          usage: { input_tokens: 0, output_tokens: 0 },
        },
      };
      const { run } = scripted(failedRun, [], [error]);
      await expect(
        withTrace(traced, () =>
          runClaude({
            topic: "refunds",
            question: "Who can approve a customer refund?",
            tools,
            run,
          }),
        ),
      ).rejects.toThrow("Rate limited.");
      // One failed call, and no made-up row for the run beside it.
      expect(await traces()).toEqual([
        {
          ...traced,
          model: "claude-haiku-5-5",
          input: 0,
          output: 0,
          cached: 0,
          timed: false,
          ok: false,
          error: "The API call failed (rate_limit).",
        },
      ]);
    });

    test("records a stream given up for a whole response as failed", async () => {
      const run = (() =>
        (async function* () {
          yield {
            type: "stream_event",
            parent_tool_use_id: null,
            ttft_ms: 700,
            event: {
              type: "message_start",
              message: { id: "msg-1", usage: responses[0].start },
            },
          };
          // No message_stop: Claude Code asks again, without a stream.
          yield {
            type: "assistant",
            parent_tool_use_id: null,
            message: {
              id: "msg-2",
              content: [],
              stop_reason: "end_turn",
              usage: { input_tokens: 1_000, output_tokens: 40 },
            },
          };
          yield { type: "result", ...success };
        })()) as unknown as QueryRun;
      await withTrace(traced, () =>
        runClaude({
          topic: "refunds",
          question: "Who can approve a customer refund?",
          tools,
          run,
        }),
      );
      const rows = await traces();
      expect(rows.map((row) => [row.ok, row.error])).toEqual([
        [false, "The stream broke off, and the SDK asked again."],
        [true, null],
      ]);
    });

    test("writes each call as it stops, so a killed run keeps it", async () => {
      let midRun = -1;
      const run = (() =>
        (async function* () {
          const { id, start, output } = responses[0];
          yield {
            type: "stream_event",
            parent_tool_use_id: null,
            ttft_ms: 700,
            event: { type: "message_start", message: { id, usage: start } },
          };
          yield {
            type: "stream_event",
            parent_tool_use_id: null,
            event: {
              type: "message_delta",
              delta: { stop_reason: "tool_use" },
              usage: { output_tokens: output },
            },
          };
          yield {
            type: "stream_event",
            parent_tool_use_id: null,
            event: { type: "message_stop" },
          };
          // The process dies here, before the run's end.
          midRun = (await traces()).length;
          throw new Error("The process was killed.");
        })()) as unknown as QueryRun;
      await expect(
        withTrace(traced, () =>
          runClaude({
            topic: "refunds",
            question: "Who can approve a customer refund?",
            tools,
            run,
          }),
        ),
      ).rejects.toThrow("killed");
      expect(midRun).toBe(1);
      // And the death adds no row: it was no model call.
      expect(await traces()).toHaveLength(1);
    });

    test("writes no row for a run that failed before Claude Code started", async () => {
      const startupFailure = {
        subtype: "error_during_execution",
        is_error: true,
        errors: ["The config file doesn't parse."],
        startup_failure_reason: "config_file_invalid",
        num_turns: 0,
        total_cost_usd: 0,
        usage: resultUsage,
      };
      const run = (() =>
        (async function* () {
          yield { type: "result", ...startupFailure };
        })()) as unknown as QueryRun;
      await expect(
        withTrace(traced, () =>
          runClaude({
            topic: "refunds",
            question: "Who can approve a customer refund?",
            tools,
            run,
          }),
        ),
      ).rejects.toThrow("config file");
      expect(await traces()).toEqual([]);
    });

    test("prices and traces a call on the model its response names", async () => {
      // Claude Code fell back to Sonnet for a whole response, and the SDK's
      // own error message names no model.
      const fallback = {
        type: "assistant",
        parent_tool_use_id: null,
        message: {
          id: "msg-0",
          model: "claude-sonnet-5-5",
          content: [],
          stop_reason: "end_turn",
          usage: { input_tokens: 1_000, output_tokens: 100 },
        },
      };
      const synthetic = {
        type: "assistant",
        parent_tool_use_id: null,
        error: "server_error",
        message: {
          id: "error-1",
          model: "<synthetic>",
          content: [],
          stop_reason: "stop_sequence",
          usage: { input_tokens: 0, output_tokens: 0 },
        },
      };
      const { run } = scripted(success, [], [fallback, synthetic]);
      const result = await withTrace(traced, () =>
        runClaude({
          topic: "refunds",
          question: "Who can approve a customer refund?",
          tools,
          run,
        }),
      );
      // Sonnet's $2 in and $10 out a million.
      expect(result.dollars).toBeCloseTo((1_000 * 2 + 100 * 10) / 1_000_000, 8);
      const rows = await query(
        "select model, dollars from traces order by seq",
      );
      expect(rows.map((row) => row.model)).toEqual([
        "claude-sonnet-5-5",
        "claude-haiku-5-5",
      ]);
      expect(Number(rows[0].dollars)).toBeCloseTo(0.003, 8);
    });

    test("records a response the SDK cut short as failed", async () => {
      const aborted = {
        type: "assistant",
        parent_tool_use_id: null,
        aborted: true,
        message: {
          id: "msg-0",
          model: "claude-haiku-5-5",
          content: [],
          stop_reason: null,
          usage: { input_tokens: 1_000, output_tokens: 20 },
        },
      };
      const { run } = scripted(success, [], [aborted]);
      await withTrace(traced, () =>
        runClaude({
          topic: "refunds",
          question: "Who can approve a customer refund?",
          tools,
          run,
        }),
      );
      expect(await traces()).toMatchObject([
        { input: 1_000, ok: false, error: "The response was cut short." },
      ]);
    });

    test("records a stream another stream replaced as failed", async () => {
      // The first stream starts and never stops; the second runs whole.
      const { run } = scripted(success, [
        { ...responses[0], id: "msg-0", output: 0 },
        responses[0],
      ]);
      const broken = (params: Parameters<QueryRun>[0]) => {
        const messages = run(params);
        return (async function* () {
          let skipped = false;
          for await (const message of messages) {
            const event = (message as { event?: { type: string } }).event;
            // Drop the first stream's stop, which a broken one never sends.
            if (!skipped && event?.type === "message_stop") {
              skipped = true;
              continue;
            }
            yield message;
          }
        })();
      };
      await withTrace(traced, () =>
        runClaude({
          topic: "refunds",
          question: "Who can approve a customer refund?",
          tools,
          run: broken as unknown as QueryRun,
        }),
      );
      const rows = await traces();
      expect(rows.map((row) => [row.ok, row.error])).toEqual([
        [false, "The stream broke off, and the SDK asked again."],
        [true, null],
      ]);
    });

    test("records a call cut short and then tried again once", async () => {
      const run = (() =>
        (async function* () {
          yield {
            type: "stream_event",
            parent_tool_use_id: null,
            ttft_ms: 700,
            event: {
              type: "message_start",
              message: { id: "msg-1", usage: responses[0].start },
            },
          };
          yield {
            type: "assistant",
            parent_tool_use_id: null,
            aborted: true,
            message: {
              id: "msg-1",
              content: [],
              stop_reason: null,
              usage: responses[0].start,
            },
          };
          yield {
            type: "system",
            subtype: "api_retry",
            attempt: 1,
            max_retries: 10,
            retry_delay_ms: 500,
            error_status: 529,
            error: "overloaded",
          };
          yield { type: "result", ...success };
        })()) as unknown as QueryRun;
      await withTrace(traced, () =>
        runClaude({
          topic: "refunds",
          question: "Who can approve a customer refund?",
          tools,
          run,
        }),
      );
      // One attempt, one row, with the error it was cut short with.
      expect(await traces()).toMatchObject([
        { input: 1_000, ok: false, error: "The response was cut short." },
      ]);
    });

    test("records an attempt the SDK tried again as a failed call", async () => {
      const retry = {
        type: "system",
        subtype: "api_retry",
        attempt: 1,
        max_retries: 10,
        retry_delay_ms: 500,
        error_status: 529,
        error: "overloaded",
      };
      const { run } = scripted(success, responses, [retry]);
      await withTrace(traced, () =>
        runClaude({
          topic: "refunds",
          question: "Who can approve a customer refund?",
          tools,
          run,
        }),
      );
      const rows = await traces();
      expect(rows.map((row) => row.ok)).toEqual([false, true, true]);
      expect(rows[0]).toMatchObject({
        input: 0,
        error: "API error 529 (overloaded)",
      });
    });

    test("records a declined answer on its call, and no other row", async () => {
      const refused = {
        subtype: "success",
        is_error: true,
        result: "The model declined to answer.",
        num_turns: 1,
        total_cost_usd: 0.0001,
        usage: resultUsage,
      };
      const { run } = scripted(refused, [
        { ...responses[0], stopReason: "refusal" },
      ]);
      await expect(
        withTrace(traced, () =>
          runClaude({
            topic: "refunds",
            question: "Who can approve a customer refund?",
            tools,
            run,
          }),
        ),
      ).rejects.toThrow("declined");
      // The call was billed, so its row keeps its tokens.
      expect(await traces()).toEqual([
        {
          ...traced,
          model: "claude-haiku-5-5",
          input: 1_000,
          output: 50,
          cached: 900,
          timed: true,
          ok: false,
          error: "The model declined to answer (refusal).",
        },
      ]);
    });

    test("records a call cut off mid-stream as its own failure", async () => {
      const run = (() =>
        (async function* () {
          yield {
            type: "stream_event",
            parent_tool_use_id: null,
            event: {
              type: "message_start",
              message: { id: "msg-1", usage: responses[0].start },
            },
          };
          throw new Error("The connection closed.");
        })()) as unknown as QueryRun;
      await expect(
        withTrace(traced, () =>
          runClaude({
            topic: "refunds",
            question: "Who can approve a customer refund?",
            tools,
            run,
          }),
        ),
      ).rejects.toThrow("The connection closed.");
      // One call, one row: the call, failed, with what it had counted.
      expect(await traces()).toEqual([
        {
          ...traced,
          model: "claude-haiku-5-5",
          input: 1_000,
          output: 1,
          cached: 900,
          timed: false,
          ok: false,
          error: "Error",
        },
      ]);
    });
  });
});
