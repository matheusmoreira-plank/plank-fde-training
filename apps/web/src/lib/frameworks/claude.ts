import {
  createSdkMcpServer,
  type HookCallback,
  type ModelUsage,
  query,
  type SDKAPIRetryMessage,
  type SDKAssistantMessage,
  type SDKMessage,
  type SDKResultMessage,
  tool as sdkTool,
} from "@anthropic-ai/claude-agent-sdk";
import { config } from "@/lib/config";
import {
  addUsage,
  MAX_STEPS,
  Meter,
  NO_USAGE,
  RESEARCH_INSTRUCTIONS,
  RESEARCH_MODEL,
  type ResearchResult,
  type Usage,
} from "@/lib/frameworks/researcher";
import {
  Notebook,
  researchTools,
  type ResearchToolsOptions,
} from "@/lib/frameworks/tools";
import { UnansweredError } from "@/lib/providers";
import { runTool } from "@/lib/tool";
import { currentTrace, recordTrace, type TraceContext } from "@/lib/tracing";

// The research agent on the Claude Agent SDK: Claude Code's own loop as a
// library. The 4 shared tools are an in-process MCP server, the SDK runs
// the loop and its context, and a PreToolUse hook logs and counts each call.
// There is no graph and no handoff: one agent, bounded by maxTurns.

export const RESEARCH_SERVER = "research";
const sdkName = (name: string) => `mcp__${RESEARCH_SERVER}__${name}`;

// One tool call, as the hook saw it before the call ran.
export type ToolLogEntry = { at: number; tool: string; input: unknown };

export type QueryRun = typeof query;

export type ClaudeRunOptions = {
  topic: string;
  question: string;
  tools?: ResearchToolsOptions;
  // The SDK's query, which a test replaces with a script.
  run?: QueryRun;
  onToolCall?: (entry: ToolLogEntry) => void;
};

export type ClaudeResult = ResearchResult & {
  // Every tool call, in order, from the hook.
  log: ToolLogEntry[];
  // The SDK's own total for the run, which checks the meter's arithmetic.
  // It comes out higher: Claude Code writes its cache for an hour, at twice
  // the input rate where the meter charges the 5-minute 1.25 times, and
  // makes a small call of its own beside the run's.
  sdkDollars: number;
  turns: number;
};

// An API call's counts, in Anthropic's own fields, where input_tokens
// leaves out the cached tokens.
type RawUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
};

// The counts a message_delta carries, each a total for the call so far
// that replaces the start's, as Anthropic's own SDK reads them; output is
// always there, the others only when the API sends them.
function merged(
  start: RawUsage,
  delta: { [Key in keyof RawUsage]?: number | null },
): RawUsage {
  const next = { ...start };
  for (const key of [
    "input_tokens",
    "output_tokens",
    "cache_read_input_tokens",
    "cache_creation_input_tokens",
  ] as const) {
    const value = delta[key];
    if (typeof value === "number") next[key] = value;
  }
  return next;
}

// A call's usage as the Meter counts it.
function usageOf(usage: RawUsage): Usage {
  const read = usage.cache_read_input_tokens ?? 0;
  const written = usage.cache_creation_input_tokens ?? 0;
  return {
    inputTokens: usage.input_tokens + read + written,
    outputTokens: usage.output_tokens,
    cacheReadTokens: read,
    cacheWriteTokens: written,
  };
}

// One API call: its counts so far, when it was sent, if known, whether it
// stopped and how long it took, and what went wrong with it, if the API
// refused it or the model declined to answer.
type Call = {
  // The model the response names, which Claude Code can change mid-run,
  // falling back to another after a refusal.
  model: string;
  usage: RawUsage;
  started: number | null;
  stopped: boolean;
  ms: number | null;
  error?: unknown;
  // Written to the traces, which happens once.
  recorded?: true;
};

// The time since a call was sent, or null when that isn't known.
function since(call: Call): number | null {
  return call.started === null ? null : performance.now() - call.started;
}

const NO_TOKENS: RawUsage = { input_tokens: 0, output_tokens: 0 };

// The model a response names, or the run's for one Claude Code made up
// itself, such as an error, which names "<synthetic>".
function modelOf(name: string | undefined): string {
  return name && name !== "<synthetic>" ? name : RESEARCH_MODEL;
}

// A declined answer, as traced() records one from the AI SDK.
function declined(): UnansweredError {
  return new UnansweredError("The model declined to answer (refusal).", []);
}

// A failed attempt the SDK tries again, as its trace keeps it: the API's
// status and the kind of error, such as "API error 529 (overloaded)".
function retryError(message: SDKAPIRetryMessage): Error {
  if (message.error_status === null) {
    return new UnansweredError(
      `The API call failed (${message.error}), and the SDK tried again.`,
      [],
    );
  }
  return Object.assign(new Error("The API call failed."), {
    status: message.error_status,
    error: { type: message.error },
  });
}

// The run's API calls, as the SDK's messages tell of them, by their
// responses' ids: message_start carries a call's input and cache counts,
// and message_delta its final output count, and any other count that
// changed. The SDK's assistant messages carry only the start's, with the
// first few output tokens. Each call is priced on its own, as a long prompt
// costs more per token. The SDK calls the model itself, past the routing
// table's tracing, so each call is written to the traces in the run's context
// once it is settled, stopped or failed, and a run killed midway keeps the
// calls it finished.
class Calls {
  private readonly all = new Map<string, Call>();
  private current: Call | undefined;

  constructor(private readonly context: TraceContext | undefined) {}

  usages(): { model: string; usage: Usage }[] {
    return [...this.all.values()].map((call) => ({
      model: call.model,
      usage: usageOf(call.usage),
    }));
  }

  async read(message: SDKMessage): Promise<void> {
    if (message.type === "stream_event") {
      const { event } = message;
      const current = this.current;
      if (event.type === "message_start") {
        // A stream that never stopped, given up for this one.
        await this.breakOff();
        // The call was sent its time to first token before it started
        // streaming, which the SDK gives on this event; without it, the
        // call's time isn't known.
        this.current = {
          model: modelOf(event.message.model),
          usage: event.message.usage,
          started:
            message.ttft_ms === undefined
              ? null
              : performance.now() - message.ttft_ms,
          stopped: false,
          ms: null,
        };
        this.all.set(event.message.id, this.current);
      } else if (event.type === "message_delta" && current !== undefined) {
        current.usage = merged(current.usage, event.usage);
        if (event.delta.stop_reason === "refusal") {
          current.error = declined();
        }
      } else if (event.type === "message_stop" && current !== undefined) {
        current.stopped = true;
        current.ms = since(current);
        await this.settle(current);
      }
    }
    if (message.type === "assistant") await this.assistant(message);
    // A failed attempt the SDK tries again: the call it cut off, if its
    // stream had started, which keeps an error it already has, such as
    // being cut short, or one of its own.
    if (message.type === "system" && message.subtype === "api_retry") {
      const error = retryError(message);
      const current = this.current;
      if (current !== undefined && !current.stopped) {
        current.error ??= error;
        current.stopped = true;
        current.ms = since(current);
        await this.settle(current);
      } else {
        const call: Call = {
          model: this.current?.model ?? RESEARCH_MODEL,
          usage: NO_TOKENS,
          started: null,
          stopped: true,
          ms: null,
          error,
        };
        this.all.set(`retry-${this.all.size}`, call);
        await this.settle(call);
      }
      this.current = undefined;
    }
  }

  private async assistant(message: SDKAssistantMessage): Promise<void> {
    // The SDK's word for a call that failed, such as rate_limit, or that it
    // cut short, by an interrupt or a broken stream, before its stop.
    const failed =
      message.error !== undefined
        ? new UnansweredError(`The API call failed (${message.error}).`, [])
        : message.aborted
          ? new UnansweredError("The response was cut short.", [])
          : undefined;
    const known = this.all.get(message.message.id);
    if (known !== undefined) {
      // A streamed call's messages share its id, and count once.
      if (failed && known.error === undefined && !known.recorded) {
        known.error = failed;
      }
      return;
    }
    // A stream that never stopped, given up for this response.
    await this.breakOff();
    // A response that came whole, without a stream, as when Claude Code
    // falls back from a stream that failed, or the SDK's error: a call of
    // its own, with its final counts.
    const call: Call = {
      model: modelOf(message.message.model),
      usage: message.message.usage,
      started: null,
      stopped: true,
      ms: null,
      ...(message.message.stop_reason === "refusal" && { error: declined() }),
      ...(failed && { error: failed }),
    };
    this.all.set(message.message.id, call);
    this.current = undefined;
    await this.settle(call);
  }

  // The calls not yet written, at the run's end. The run's failure belongs
  // to the call it cut off, one that started and never stopped. A failure
  // with no such call writes no row: the SDK reports a failed API call
  // itself, as an error message, a retry or a broken stream, and any other
  // failure, such as Claude Code exiting or failing to start, made no call.
  async finish(failure: unknown) {
    const cutOff =
      failure === undefined
        ? undefined
        : [...this.all.values()].findLast(
            (call) => !call.stopped && !call.error && !call.recorded,
          );
    if (cutOff) cutOff.error = failure;
    for (const call of this.all.values()) await this.settle(call);
  }

  // The current stream, when it never stopped and the SDK has moved on to
  // another response: a failed call, as its partial counts are billed and
  // its answer lost.
  private async breakOff(): Promise<void> {
    const current = this.current;
    if (current === undefined || current.stopped) return;
    current.error ??= new UnansweredError(
      "The stream broke off, and the SDK asked again.",
      [],
    );
    current.stopped = true;
    current.ms = since(current);
    await this.settle(current);
  }

  private async settle(call: Call): Promise<void> {
    if (!this.context || call.recorded) return;
    call.recorded = true;
    await recordTrace({
      ...this.context,
      model: call.model,
      usage: usageOf(call.usage),
      ms: call.ms,
      error: call.error,
    });
  }
}

// What the SDK counted, per model, that the stream didn't show: Claude
// Code's own side calls, and the rest of a response cut short before its
// final counts. The calls behind it aren't known, so each model's is priced
// as one call, and it goes in the run's totals but not the traces.
function unseen(
  counted: Record<string, ModelUsage>,
  seen: { model: string; usage: Usage }[],
): { model: string; usage: Usage }[] {
  return Object.entries(counted).flatMap(([model, sdk]) => {
    const own = seen
      .filter((call) => call.model === model)
      .reduce((sum, call) => addUsage(sum, call.usage), NO_USAGE);
    const read = Math.max(0, sdk.cacheReadInputTokens - own.cacheReadTokens);
    const written = Math.max(
      0,
      sdk.cacheCreationInputTokens - own.cacheWriteTokens,
    );
    const fresh = Math.max(
      0,
      sdk.inputTokens -
        (own.inputTokens - own.cacheReadTokens - own.cacheWriteTokens),
    );
    const output = Math.max(0, sdk.outputTokens - own.outputTokens);
    if (fresh + read + written + output === 0) return [];
    return [
      {
        model,
        usage: {
          inputTokens: fresh + read + written,
          outputTokens: output,
          cacheReadTokens: read,
          cacheWriteTokens: written,
        },
      },
    ];
  });
}

export async function runClaude({
  topic,
  question,
  tools: toolOptions,
  run = query,
  onToolCall,
}: ClaudeRunOptions): Promise<ClaudeResult> {
  const started = Date.now();
  const notebook = new Notebook();
  const tools = researchTools(notebook, toolOptions);
  const server = createSdkMcpServer({
    name: RESEARCH_SERVER,
    version: "1.0.0",
    tools: tools.map((entry) =>
      sdkTool(
        entry.name,
        entry.description,
        entry.input.shape,
        async (args) => {
          const call = await runTool(tools, entry.name, args);
          return {
            content: [{ type: "text", text: call.result }],
            isError: call.failed,
          };
        },
      ),
    ),
  });

  // PreToolUse on every tool: logs the call with its time and input, which
  // also counts it.
  const log: ToolLogEntry[] = [];
  const count: HookCallback = async (input) => {
    if (input.hook_event_name === "PreToolUse") {
      const entry = {
        at: Date.now() - started,
        tool: input.tool_name.replace(sdkName(""), ""),
        input: input.tool_input,
      };
      log.push(entry);
      onToolCall?.(entry);
    }
    return {};
  };

  const messages = run({
    prompt: question,
    options: {
      // A string replaces the SDK's own system prompt.
      systemPrompt: RESEARCH_INSTRUCTIONS,
      mcpServers: { [RESEARCH_SERVER]: server },
      // That server alone, whatever other servers the machine configures.
      strictMcpConfig: true,
      // No built-in tool, such as the file and shell tools, and only the
      // server's 4 allowed: dontAsk refuses anything else without asking.
      tools: [],
      allowedTools: tools.map((entry) => sdkName(entry.name)),
      permissionMode: "dontAsk",
      hooks: { PreToolUse: [{ hooks: [count] }] },
      // The stream's events, for each call's final usage.
      includePartialMessages: true,
      maxTurns: MAX_STEPS,
      model: RESEARCH_MODEL,
      // No settings, CLAUDE.md or session files from the machine.
      settingSources: [],
      persistSession: false,
      // Claude Code signs in as it does on this machine, not with the
      // model key the web app uses.
      env: config.agentSdkEnv,
    },
  });

  const calls = new Calls(currentTrace());
  let result: SDKResultMessage | undefined;
  let failure: unknown;
  try {
    for await (const message of messages) {
      await calls.read(message);
      if (message.type === "result") result = message;
    }
    if (!result) {
      throw new Error("The Claude Agent SDK ended without a result.");
    }
    // The turn limit ends the run as the step limit does on the other
    // frameworks: with what the notebook holds by then.
    if (result.subtype !== "success" && result.subtype !== "error_max_turns") {
      throw new Error(
        `The Claude Agent SDK's run failed (${result.subtype}): ${result.errors.join("; ")}`,
      );
    }
    if (result.subtype === "success" && result.is_error) {
      throw new Error(`The Claude Agent SDK's run failed: ${result.result}`);
    }
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    await calls.finish(failure);
  }

  const meter = new Meter();
  const seen = calls.usages();
  for (const { model, usage } of seen) meter.add(usage, model);
  // The SDK's totals per model, which a scripted run may leave out.
  for (const { model, usage } of unseen(result.modelUsage ?? {}, seen)) {
    meter.add(usage, model);
  }
  return {
    framework: "claude",
    topic,
    report: notebook.report,
    findings: notebook.findings,
    toolCalls: log.length,
    usage: meter.usage,
    dollars: meter.dollars,
    ms: Date.now() - started,
    log,
    sdkDollars: result.total_cost_usd,
    turns: result.num_turns,
  };
}
