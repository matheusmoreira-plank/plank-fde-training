import {
  Annotation,
  BaseCheckpointSaver,
  END,
  type LangGraphRunnableConfig,
  MemorySaver,
  START,
  StateGraph,
} from "@langchain/langgraph";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import pg from "pg";
import { z } from "zod";
import {
  generateText,
  type LanguageModel,
  type ModelMessage,
  tool as sdkTool,
  type ToolResultPart,
  type ToolSet,
} from "ai";
import { config } from "@/lib/config";
import { costOf } from "@/lib/providers";
import {
  addUsage,
  MAX_STEPS,
  NO_USAGE,
  RESEARCH_INSTRUCTIONS,
  type ResearchResult,
  type Usage,
} from "@/lib/frameworks/researcher";
import {
  type Finding,
  Notebook,
  researchTools,
  type ResearchToolsOptions,
} from "@/lib/frameworks/tools";
import { runTool, type Tool, type ToolCall } from "@/lib/tool";

// The research agent as a LangGraph.js graph: nodes are functions over a
// typed state, edges are static or conditional, and a checkpointer saves the
// state after every node, so a run killed midway continues from the last
// node it finished. The nodes call the model through the AI SDK, as the rest
// of WorkBot does, so their calls are traced and priced like any other; the
// graph supplies the state, the control flow and the checkpoints.
//
//   START → plan → research ⇄ tools
//                     ↓ (no tool calls, or from tools at the step limit)
//                   write ↺ (a refused report, within the limit)
//                     ↓
//                    END

const sum = (a: number, b: number) => a + b;

// Each field has a default and a reducer, which merges a node's update into
// the state, so a node returns only what it changed. A field can't share a
// node's name, so the plan is folded into the question's message rather than
// kept in a field called plan.
const ResearchState = Annotation.Root({
  question: Annotation<string>(),
  messages: Annotation<ModelMessage[]>({
    reducer: (a, b) => a.concat(b),
    default: () => [],
  }),
  findings: Annotation<Finding[]>({
    reducer: (a, b) => a.concat(b),
    default: () => [],
  }),
  usage: Annotation<Usage>({ reducer: addUsage, default: () => NO_USAGE }),
  dollars: Annotation<number>({ reducer: sum, default: () => 0 }),
  toolCalls: Annotation<number>({ reducer: sum, default: () => 0 }),
  steps: Annotation<number>({ reducer: sum, default: () => 0 }),
  // Each node's own time, so a resumed run counts the time it spent before
  // the kill, and not the time it lay stopped.
  ms: Annotation<number>({ reducer: sum, default: () => 0 }),
  report: Annotation<string | undefined>(),
  // Set by write, the last node: a thread is finished only when it holds
  // this, as an empty next can also mean a node's writes were saved and the
  // checkpoint after them wasn't.
  done: Annotation<boolean>(),
});
type State = typeof ResearchState.State;

const RESEARCH_TOOLS = ["web_search", "read_url", "save_finding"];
const MAX_OUTPUT_TOKENS = 3_000;
// The AI SDK retries a failed call twice by default, and each try would be a
// model call the step limit doesn't count. A failed call ends the run
// instead, and the checkpoints are the retry: started again on its thread,
// the run continues from the node that failed.
const MAX_RETRIES = 0;

function sdkTools(tools: readonly Tool[]): ToolSet {
  return Object.fromEntries(
    tools.map((entry) => [
      entry.name,
      sdkTool({ description: entry.description, inputSchema: entry.input }),
    ]),
  );
}

// One model call's usage and price, as the state's reducers add them up: a
// call is priced at its own prompt's rates, as the Meter does.
function spend(
  result: Awaited<ReturnType<typeof generateText>>,
  modelId: string,
): Pick<State, "usage" | "dollars"> {
  const usage: Usage = {
    inputTokens: result.usage.inputTokens ?? 0,
    outputTokens: result.usage.outputTokens ?? 0,
    cacheReadTokens: result.usage.inputTokenDetails.cacheReadTokens ?? 0,
    cacheWriteTokens: result.usage.inputTokenDetails.cacheWriteTokens ?? 0,
  };
  return { usage, dollars: costOf(modelId, usage) };
}

// A notebook that starts with the findings the state already holds, so a
// repeat is caught, and a node returns only the findings it added.
function notebookOf(state: State): Notebook {
  const notebook = new Notebook();
  for (const finding of state.findings) notebook.save(finding);
  return notebook;
}

// The history without the model's thinking. Anthropic signs a thinking block
// to the tools of the call that made it, and refuses it in a call with other
// tools ("The `tools` list differs from the one this block was created
// with"), so the write node, which binds only write_report, sends none: it
// continues no tool turn, so it needs none.
function withoutReasoning(messages: ModelMessage[]): ModelMessage[] {
  return messages.map((message) =>
    message.role === "assistant" && typeof message.content !== "string"
      ? {
          ...message,
          content: message.content.filter((part) => part.type !== "reasoning"),
        }
      : message,
  );
}

// A call's result as the model reads it, an error when the tool refused.
function toolResult(
  call: { toolCallId: string; toolName: string },
  ran: Pick<ToolCall, "result" | "failed">,
): ToolResultPart {
  return {
    type: "tool-result",
    toolCallId: call.toolCallId,
    toolName: call.toolName,
    output: ran.failed
      ? { type: "error-text", value: ran.result }
      : { type: "text", value: ran.result },
  };
}

function toolCallsOf(message: ModelMessage | undefined) {
  if (message?.role !== "assistant" || typeof message.content === "string") {
    return [];
  }
  return message.content.filter((part) => part.type === "tool-call");
}

export type ResearchGraphOptions = {
  // The model, or a function that makes it at the first call, so a run
  // that calls none, such as a finished thread's, needs no model key.
  model: LanguageModel | (() => LanguageModel);
  checkpointer: BaseCheckpointSaver;
  tools?: ResearchToolsOptions;
};

export function researchGraph({
  model,
  checkpointer,
  tools: toolOptions,
}: ResearchGraphOptions) {
  let made: LanguageModel | undefined;
  const modelNow = (): LanguageModel =>
    (made ??= typeof model === "function" ? model() : model);
  const modelId = () => {
    const current = modelNow();
    return typeof current === "string" ? current : current.modelId;
  };
  const toolsFor = (notebook: Notebook) => researchTools(notebook, toolOptions);

  // Once: a short plan, folded into the question. It ends with a user
  // message, as a conversation that ends on the assistant's turn reads as a
  // prefill, which Haiku 5.5 refuses.
  async function plan(
    state: State,
    signal?: AbortSignal,
  ): Promise<Partial<State>> {
    // Calls cut off before a resume count too, so the limit can be reached
    // here: the run goes on to the report without a plan.
    if (state.steps >= MAX_STEPS - 1) return {};
    const result = await generateText({
      model: modelNow(),
      instructions: RESEARCH_INSTRUCTIONS,
      messages: [
        {
          role: "user",
          content: `${state.question}\n\nBefore you start, plan the research in 2 to 4 short lines: the searches you will run. Don't call a tool yet.`,
        },
      ],
      maxOutputTokens: 400,
      maxRetries: MAX_RETRIES,
      abortSignal: signal,
    });
    return {
      messages: [
        {
          role: "user",
          content: `${state.question}\n\nYour plan:\n${result.text.trim()}\n\nNow carry it out with the tools.`,
        },
      ],
      steps: 1,
      ...spend(result, modelId()),
    };
  }

  // A turn with the research tools bound: the model reads and saves, and
  // asks for the tools to run.
  async function research(
    state: State,
    signal?: AbortSignal,
  ): Promise<Partial<State>> {
    // At the limit, which a resume's count can reach, the last call is kept
    // for the report.
    if (state.steps >= MAX_STEPS - 1) return {};
    const tools = toolsFor(notebookOf(state)).filter((entry) =>
      RESEARCH_TOOLS.includes(entry.name),
    );
    const result = await generateText({
      model: modelNow(),
      instructions: RESEARCH_INSTRUCTIONS,
      messages: state.messages,
      tools: sdkTools(tools),
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      maxRetries: MAX_RETRIES,
      abortSignal: signal,
    });
    return {
      // The assistant's message with its tool calls; the tools node answers
      // each call itself.
      messages: result.response.messages.filter(
        (message) => message.role !== "tool",
      ),
      steps: 1,
      ...spend(result, modelId()),
    };
  }

  // Runs the shared tools against a notebook of the node's own, and returns
  // what they saved as state, so a resumed run still has its findings.
  async function runTools(state: State): Promise<Partial<State>> {
    const notebook = notebookOf(state);
    const saved = notebook.findings.length;
    const tools = toolsFor(notebook).filter((entry) =>
      RESEARCH_TOOLS.includes(entry.name),
    );
    const calls = toolCallsOf(state.messages.at(-1));
    const results: ToolResultPart[] = [];
    for (const call of calls) {
      results.push(
        toolResult(call, await runTool(tools, call.toolName, call.input)),
      );
    }
    return {
      messages: [{ role: "tool", content: results }],
      findings: notebook.findings.slice(saved),
      toolCalls: calls.length,
    };
  }

  // The report, with only write_report bound and the model made to call it.
  // With no finding there is nothing to report, and at the limit no call
  // left, so the run ends without a call. A report write_report refuses goes back to the model with the
  // tool's error while the step limit allows another call, and at the limit
  // the run ends without one; each try is counted and priced either way.
  async function write(
    state: State,
    signal?: AbortSignal,
  ): Promise<Partial<State>> {
    if (state.findings.length === 0 || state.steps >= MAX_STEPS) {
      return { done: true };
    }
    const notebook = notebookOf(state);
    const writeReport = toolsFor(notebook).filter(
      (entry) => entry.name === "write_report",
    );
    const ask: ModelMessage = {
      role: "user",
      content: `Write the report now with write_report, from these findings only:\n${state.findings.map((finding, index) => `${index + 1}. ${finding.text} [${finding.source}]`).join("\n")}`,
    };
    const result = await generateText({
      model: modelNow(),
      instructions: RESEARCH_INSTRUCTIONS,
      messages: [...withoutReasoning(state.messages), ask],
      tools: sdkTools(writeReport),
      toolChoice: { type: "tool", toolName: "write_report" },
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      maxRetries: MAX_RETRIES,
      abortSignal: signal,
    });
    // Every call is answered, as the API refuses a call without a result:
    // the first that write_report takes writes the report, and any after it
    // isn't run.
    const results: ToolResultPart[] = [];
    let written = false;
    for (const call of result.toolCalls) {
      const ran: Pick<ToolCall, "result" | "failed"> = written
        ? { failed: true, result: "Not run: the report is already written." }
        : await runTool(writeReport, call.toolName, call.input);
      written ||= !ran.failed;
      results.push(toolResult(call, ran));
    }
    const tried = {
      steps: 1,
      toolCalls: result.toolCalls.length,
      ...spend(result, modelId()),
    };
    if (written) {
      return {
        ...tried,
        messages: [ask],
        report: notebook.report,
        done: true,
      };
    }
    // The refused calls and the tool's errors, for the next try to read.
    return {
      ...tried,
      messages: [
        ask,
        ...result.response.messages.filter(
          (message) => message.role !== "tool",
        ),
        ...(results.length > 0
          ? [{ role: "tool" as const, content: results }]
          : []),
      ],
      done: state.steps + 1 >= MAX_STEPS,
    };
  }

  // To the tools while the model calls them, and to the report when it
  // stops.
  function afterResearch(state: State): "tools" | "write" {
    return toolCallsOf(state.messages.at(-1)).length > 0 ? "tools" : "write";
  }

  // Back to research within the step limit, and to the report at it. Every
  // model call counts, the plan and the report included, so the last call is
  // kept for write; the tools cost none, so the last turn's calls still run
  // and its findings reach the report.
  function afterTools(state: State): "research" | "write" {
    return state.steps < MAX_STEPS - 1 ? "research" : "write";
  }

  // Done once the report is written, or nothing is left to write it with;
  // a refused report is tried again.
  function afterWrite(state: State): "write" | typeof END {
    return state.done ? END : "write";
  }

  // A node's update, with the time it took. A node's model call stops with
  // the run, when its signal aborts.
  const timed =
    (node: (state: State, signal?: AbortSignal) => Promise<Partial<State>>) =>
    async (
      state: State,
      runConfig: LangGraphRunnableConfig,
    ): Promise<Partial<State>> => {
      const started = Date.now();
      const update = await node(state, runConfig.signal);
      return { ...update, ms: Date.now() - started };
    };

  return new StateGraph(ResearchState)
    .addNode("plan", timed(plan))
    .addNode("research", timed(research))
    .addNode("tools", timed(runTools))
    .addNode("write", timed(write))
    .addEdge(START, "plan")
    .addEdge("plan", "research")
    .addConditionalEdges("research", afterResearch, ["tools", "write"])
    .addConditionalEdges("tools", afterTools, ["research", "write"])
    .addConditionalEdges("write", afterWrite, ["write", END])
    .compile({ checkpointer });
}

// Holds a thread for one run, so 2 runs never advance it at once, and
// gives back its release and a signal that aborts if the hold is lost, or
// throws while another run holds it.
export type Held = { release: () => Promise<void>; lost: AbortSignal };
export type Hold = (threadId: string) => Promise<Held>;

function alreadyRunning(threadId: string): Error {
  return new Error(
    `Thread ${threadId} is already running. Wait for that run to end, or start a new --thread.`,
  );
}

// The checkpointer as a held run sees it: each write checks the hold
// first, at the moment it writes, so a run whose hold was lost midway
// never writes beside the run that holds the thread by then. Reads go
// through as they are.
class HeldCheckpointer extends BaseCheckpointSaver {
  constructor(
    private readonly inner: BaseCheckpointSaver,
    private readonly lost: AbortSignal,
  ) {
    super(inner.serde);
  }

  getTuple(...args: Parameters<BaseCheckpointSaver["getTuple"]>) {
    return this.inner.getTuple(...args);
  }

  list(...args: Parameters<BaseCheckpointSaver["list"]>) {
    return this.inner.list(...args);
  }

  getNextVersion(...args: Parameters<BaseCheckpointSaver["getNextVersion"]>) {
    return this.inner.getNextVersion(...args);
  }

  getDeltaChannelHistory(
    ...args: Parameters<BaseCheckpointSaver["getDeltaChannelHistory"]>
  ) {
    return this.inner.getDeltaChannelHistory(...args);
  }

  async put(...args: Parameters<BaseCheckpointSaver["put"]>) {
    this.lost.throwIfAborted();
    return this.inner.put(...args);
  }

  async putWrites(...args: Parameters<BaseCheckpointSaver["putWrites"]>) {
    this.lost.throwIfAborted();
    return this.inner.putWrites(...args);
  }

  async deleteThread(...args: Parameters<BaseCheckpointSaver["deleteThread"]>) {
    this.lost.throwIfAborted();
    return this.inner.deleteThread(...args);
  }
}

// The threads this process is running, as a hold for memory's checkpoints.
const running = new Set<string>();
export const holdInProcess: Hold = async (threadId) => {
  if (running.has(threadId)) throw alreadyRunning(threadId);
  running.add(threadId);
  return {
    release: async () => {
      running.delete(threadId);
    },
    lost: new AbortController().signal,
  };
};

// pg_try_advisory_xact_lock's answer.
const lockRow = z.object({ held: z.boolean() });

// How often a held lock's connection runs a statement.
const KEEP_ALIVE_MS = 10_000;

// A lock across processes: a transaction's advisory lock, on a connection
// of its own, kept open until the release. A pooler in transaction mode,
// such as Neon's, keeps one session for a transaction, where it wouldn't
// for a session's lock, and a killed process's transaction ends, lock and
// all, with its connection. The connection runs a statement every 10
// seconds, so a server's idle_in_transaction_session_timeout doesn't end
// the transaction mid-run, and a connection that fails aborts lost.
// Without wait, it gives back undefined while another process holds the
// key.
async function lockOn(
  pool: pg.Pool,
  key: string,
  { wait }: { wait: boolean },
): Promise<Held | undefined> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    if (wait) {
      await client.query(
        "select pg_advisory_xact_lock(hashtextextended($1, 0))",
        [key],
      );
    } else {
      const { rows } = await client.query(
        "select pg_try_advisory_xact_lock(hashtextextended($1, 0)) as held",
        [key],
      );
      // A row that isn't the answer is an error, not a lock held elsewhere.
      const { held } = lockRow.parse(rows[0]);
      if (!held) {
        await client.query("rollback");
        client.release();
        return undefined;
      }
    }
  } catch (error) {
    // Its state unknown, the connection is closed rather than reused.
    client.release(true);
    throw error;
  }
  const lost = new AbortController();
  const onError = (error: Error) =>
    lost.abort(new Error(`The lock ${key} was lost: ${error.message}`));
  client.on("error", onError);
  const keepAlive = setInterval(() => {
    client.query("select 1").catch(onError);
  }, KEEP_ALIVE_MS);
  keepAlive.unref();
  return {
    lost: lost.signal,
    // A connection that failed took its transaction and lock with it, so
    // the release never fails: it closes the connection instead.
    release: async () => {
      clearInterval(keepAlive);
      client.off("error", onError);
      if (lost.signal.aborted) {
        client.release(true);
        return;
      }
      try {
        await client.query("rollback");
        client.release();
      } catch {
        client.release(true);
      }
    },
  };
}

// A checkpointer that outlives the process (durable): Postgres's, in a
// schema of its own, when DATABASE_URL is a Postgres address, and memory's
// otherwise, as in the tests, whose threads end with the process. The
// Postgres one opens its own pool, so close it when done.
export async function openCheckpointer(
  databaseUrl = config.databaseUrl,
): Promise<{
  checkpointer: BaseCheckpointSaver;
  durable: boolean;
  hold: Hold;
  close: () => Promise<void>;
}> {
  if (databaseUrl && /^postgres(ql)?:\/\//.test(databaseUrl)) {
    const pool = new pg.Pool({ connectionString: databaseUrl });
    // An idle connection the server or a pooler closes is dropped from the
    // pool, which opens another when needed; without a listener, its error
    // would end the process mid-run.
    pool.on("error", (error) => {
      console.warn(
        `LangGraph's checkpoints lost an idle connection: ${error.message}`,
      );
    });
    const saver = new PostgresSaver(pool, undefined, { schema: "langgraph" });
    // One process at a time runs the checkpointer's migrations, which
    // would otherwise both insert the same version on a new database.
    const setupLock = await lockOn(pool, "langgraph:setup", { wait: true });
    try {
      await saver.setup();
    } finally {
      await setupLock?.release();
    }
    // A thread is held for its run, so 2 processes never run it at once,
    // under keys of their own, so no thread's name is setup's key.
    const hold: Hold = async (threadId) => {
      const held = await lockOn(pool, `langgraph:thread:${threadId}`, {
        wait: false,
      });
      if (held === undefined) throw alreadyRunning(threadId);
      return held;
    };
    return {
      checkpointer: saver,
      durable: true,
      hold,
      close: () => saver.end(),
    };
  }
  return {
    checkpointer: new MemorySaver(),
    durable: false,
    hold: holdInProcess,
    close: async () => {},
  };
}

export type RunOptions = ResearchGraphOptions & {
  topic: string;
  question: string;
  threadId: string;
  // The checkpointer's hold from openCheckpointer; this process's own by
  // default.
  hold?: Hold;
};

// Each model node, and the node whose edges lead to it again.
const ENTERED_FROM: Record<string, string> = {
  plan: START,
  research: "tools",
  write: "write",
};

// How a run found its thread: new, stopped midway, or finished already.
export type ThreadStart = "new" | "resumed" | "finished";

// Runs a topic on its thread. A thread whose last run stopped midway
// continues from its last checkpoint; a new one starts from the question.
// The thread is held from reading its state to the run's end, so no other
// run reads it in between.
export async function runLangGraph({
  hold = holdInProcess,
  ...options
}: RunOptions): Promise<ResearchResult & { thread: ThreadStart }> {
  const { release, lost } = await hold(options.threadId);
  try {
    // A run whose hold is lost stops, so it never runs beside another.
    return await runThread(options, lost);
  } finally {
    await release();
  }
}

async function runThread(
  { topic, question, threadId, ...options }: Omit<RunOptions, "hold">,
  signal: AbortSignal,
): Promise<ResearchResult & { thread: ThreadStart }> {
  const graph = researchGraph({
    ...options,
    checkpointer: new HeldCheckpointer(options.checkpointer, signal),
  });
  const runConfig = {
    configurable: { thread_id: threadId },
    // A model call is at most 2 nodes, a research turn and its tools, or a
    // try at the report, with a few to spare.
    recursionLimit: MAX_STEPS * 2 + 5,
    // Each checkpoint is saved before the next node starts, so a kill never
    // loses a node that finished: by default LangGraph saves it while the
    // next node runs.
    durability: "sync" as const,
    signal,
  };
  const snapshot = await graph.getState(runConfig);
  const saved = snapshot.values as Partial<State>;
  // A thread continues only the question it was started on, so a report is
  // never saved under another topic.
  if (saved.question !== undefined && saved.question !== question) {
    throw new Error(
      `Thread ${threadId} holds a run on another question ("${saved.question}"). Resume it with its own --topic, or start ${topic} on a new --thread.`,
    );
  }
  const thread: ThreadStart = saved.done
    ? "finished"
    : saved.question !== undefined
      ? "resumed"
      : "new";
  // A model call cut off by a kill or a failure may have reached the
  // model, so it counts when its thread resumes: started again and again, a
  // thread still makes at most MAX_STEPS calls. The step is added as the
  // node whose edges lead to the cut-off node again, which stays next, or
  // gives way to the report at the limit.
  const cutOff = snapshot.next.find((node) => node in ENTERED_FROM);
  if (thread === "resumed" && cutOff !== undefined) {
    // Never written once the hold is lost: another run may hold the thread.
    signal.throwIfAborted();
    await graph.updateState(
      { configurable: runConfig.configurable, signal },
      { steps: 1 },
      ENTERED_FROM[cutOff],
    );
  }
  // A finished thread isn't run again, as its reducers would add the new
  // run's messages, findings, usage and steps to the old ones: it returns
  // what it saved, so a report lost after the run can be kept again.
  const state =
    thread === "finished"
      ? (saved as State)
      : ((await graph.invoke(
          thread === "resumed" ? null : { question },
          runConfig,
        )) as State);
  return {
    framework: "langgraph",
    topic,
    report: state.report,
    findings: state.findings,
    toolCalls: state.toolCalls,
    usage: state.usage,
    dollars: state.dollars,
    ms: state.ms,
    thread,
  };
}
