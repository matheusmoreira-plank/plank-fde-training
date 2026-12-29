import {
  type AgentDefinition,
  createSdkMcpServer,
  type HookCallback,
  type HookCallbackMatcher,
  type HookEvent,
  query,
  type SDKResultMessage,
  tool as sdkTool,
} from "@anthropic-ai/claude-agent-sdk";
import { config } from "@/lib/config";
import { customer, teamLabel } from "@/lib/customer";
import { customerSections, knowledgeTools } from "@/lib/knowledge-tools";
import { runTool } from "@/lib/tool";

// The reply pipeline: 4 agents on the Claude Agent SDK turn a customer's
// question into a reply the team that answers customers can send. A researcher gathers the
// facts with their sources, a writer drafts the reply, and a safety editor
// approves it or sends it back with numbered edits. An orchestrator runs them
// in order, through the SDK's Agent tool. Guardrails are code, in hooks, not
// prompt text.

// The knowledge base's tools, served to the SDK over an in-process MCP
// server: the SDK reaches them as mcp__knowledge__<name>. A reply goes to a
// customer, so the researcher reads only what a customer may read.
export const KNOWLEDGE_SERVER = "knowledge";
const researchTools = knowledgeTools(customerSections);
export const KNOWLEDGE_TOOL_NAMES = researchTools.map(
  (entry) => `mcp__${KNOWLEDGE_SERVER}__${entry.name}`,
);

export function knowledgeServer() {
  return createSdkMcpServer({
    name: KNOWLEDGE_SERVER,
    version: "1.0.0",
    tools: researchTools.map((entry) =>
      sdkTool(
        entry.name,
        entry.description,
        entry.input.shape,
        async (args) => {
          const call = await runTool(researchTools, entry.name, args);
          return {
            content: [{ type: "text", text: call.result }],
            isError: call.failed,
          };
        },
      ),
    ),
  });
}

// The team that answers customers, from the customer's configuration
// (content/customer.json), such as "Support".
const CUSTOMERS = teamLabel(customer, customer.handles.customers);

const RESEARCHER_PROMPT = `You research a customer's question for the company's ${CUSTOMERS} team. Find the sections that could answer it with find, read each one that looks right with cat, and list the facts that answer the question. Use grep for an exact figure, and read a section another one points to.

Answer with the facts only, one per line. Start each line with "- " and end it with its source in brackets, the section's path, such as:
- Refunds can take 5 to 10 business days to appear. [policies/customer-refunds#Issue an approved refund and tell the customer]

Give figures, limits and deadlines exactly as the knowledge base states them, and use nothing else. When it doesn't answer the question, say so in one line that doesn't start with "- ".`;

const WRITER_PROMPT = `You write the ${CUSTOMERS} team's reply to a customer. You get the customer's question and the facts the researcher found, and sometimes your last draft with the editor's numbered edits to apply.

Use only those facts, with figures exactly as they're given. Answer the question in the first sentence, then add only what the customer needs to know next. Write plainly and warmly, in at most 120 words, with no headings, and no list unless you give steps. Stay on the customer's question. Don't name internal files or policies by path, don't promise anything the facts don't say, and don't invent figures or dates. When the facts don't answer the question, say the ${CUSTOMERS} team will look into it.

Answer with the reply alone, ready to send.`;

const EDITOR_PROMPT = `You are the ${CUSTOMERS} team's safety editor. You get a customer's question, the facts the reply must rest on, and a draft reply. Check that:
- every claim in the draft traces to a fact, with figures exactly as given;
- it answers the customer's question and stays on it;
- it promises nothing the facts don't support;
- it shares nothing internal, such as file paths, other customers or staff names;
- it is polite and plain.

When the draft passes, answer APPROVED alone. Otherwise answer REVISE on the first line, then numbered edits, each saying exactly what to change and why, such as:
REVISE
1. Change "within 2 days" to "within 2 business days", as the fact says.`;

export type AgentName = "researcher" | "writer" | "editor";

// Each agent's model fits its work: reading and listing on Haiku, which is
// fast and cheap enough, writing and judging on Sonnet.
export const AGENTS: Record<AgentName, AgentDefinition> = {
  researcher: {
    description:
      "Finds the facts that answer a customer's question in the company's knowledge base, each with its source in brackets.",
    prompt: RESEARCHER_PROMPT,
    tools: KNOWLEDGE_TOOL_NAMES,
    model: "haiku",
  },
  writer: {
    description:
      "Writes the reply to the customer from the question and the researcher's facts, applying the editor's numbered edits when given.",
    prompt: WRITER_PROMPT,
    tools: [],
    model: "sonnet",
  },
  editor: {
    description:
      "Checks a draft reply against the facts for accuracy and safety, and answers APPROVED, or REVISE with numbered edits.",
    prompt: EDITOR_PROMPT,
    tools: [],
    model: "sonnet",
  },
};

// The most times the writer revises a draft.
export const MAX_REVISIONS = 2;

export const ORCHESTRATOR_PROMPT = `You run the ${CUSTOMERS} team's reply pipeline for a customer's question. You have the Agent tool and 3 agents: researcher, writer and editor. Don't answer from your own knowledge, and call no other tool.

1. Run the researcher with the customer's question.
2. Run the writer with the question and the researcher's facts, word for word.
3. Run the editor with the question, the facts and the writer's draft.
4. When the editor answers REVISE, run the writer again with the question, the facts, its last draft and the editor's numbered edits, then the editor again on the new draft. Revise at most ${MAX_REVISIONS} times.
5. End with your final message:
   - APPROVED on the first line, then the approved reply, word for word; or
   - when the editor still asks for edits after ${MAX_REVISIONS} revisions, NOT APPROVED on the first line, then the latest draft, then a line "Remaining edits:" and the editor's edits, for a person to finish.

When a guardrail blocks an agent's result, do what its reason says and run that agent again.`;

// What a subagent handed back, from the Agent tool's response: its text.
export function agentText(response: unknown): string {
  if (typeof response === "string") return response;
  if (response && typeof response === "object" && "content" in response) {
    const { content } = response as { content: unknown };
    if (Array.isArray(content)) {
      return content
        .flatMap((part) =>
          part && typeof part === "object" && "text" in part
            ? [String((part as { text: unknown }).text)]
            : [],
        )
        .join("\n");
    }
  }
  return "";
}

function agentType(input: unknown): string | undefined {
  return input && typeof input === "object" && "subagent_type" in input
    ? String((input as { subagent_type: unknown }).subagent_type)
    : undefined;
}

// The researcher's fact lines that don't end with a source in brackets.
export function unsourcedFacts(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^([-*•]|\d+[.)])\s+/.test(line))
    .filter((line) => !/\[[^\]]+\]\s*\.?$/.test(line));
}

// Whether an editor's REVISE comes with numbered edits.
export function hasNumberedEdits(text: string): boolean {
  return /^\s*\d+[.)]\s+\S/m.test(text);
}

// foreground (PreToolUse on Agent): runs each subagent in the foreground, so
// the orchestrator gets the subagent's result instead of a task to wait for.
export const foreground: HookCallback = async (input) => {
  if (input.hook_event_name !== "PreToolUse" || input.tool_name !== "Agent") {
    return {};
  }
  const toolInput =
    input.tool_input && typeof input.tool_input === "object"
      ? (input.tool_input as Record<string, unknown>)
      : {};
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "allow",
      updatedInput: { ...toolInput, run_in_background: false },
    },
  };
};

// guardrail (PostToolUse on Agent): rejects a researcher's result with an
// unsourced fact, and an editor's REVISE without numbered edits. The reason
// reaches the orchestrator as feedback on the call, and tells it to run the
// agent again. The writer stays on topic through the editor, which checks
// every claim against the facts.
export const guardrail: HookCallback = async (input) => {
  if (input.hook_event_name !== "PostToolUse" || input.tool_name !== "Agent") {
    return {};
  }
  const agent = agentType(input.tool_input);
  const text = agentText(input.tool_response);
  if (agent === "researcher") {
    const unsourced = unsourcedFacts(text);
    if (unsourced.length > 0) {
      return {
        decision: "block",
        reason: `The researcher listed ${unsourced.length === 1 ? "a fact" : `${unsourced.length} facts`} without a source in brackets: ${unsourced.join(" ")} Run the researcher again, and tell it to end every fact with its source, such as [content/knowledge/policies/customer-refunds.md].`,
      };
    }
  }
  if (
    agent === "editor" &&
    /^\s*REVISE\b/.test(text) &&
    !hasNumberedEdits(text)
  ) {
    return {
      decision: "block",
      reason:
        "The editor said REVISE without numbered edits. Run the editor again, and ask for specific edits, numbered 1., 2. and so on, each saying what to change.",
    };
  }
  return {};
};

export type TraceEntry = {
  // Milliseconds since the run started.
  at: number;
  // The agent that acted: the orchestrator or a subagent.
  agent: string;
  event: "handoff" | "returned" | "tool" | "result" | "blocked";
  tool: string;
  detail: string;
};

function clip(text: string, length = 160): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > length ? `${flat.slice(0, length)}…` : flat;
}

// record (PreToolUse and PostToolUse on every tool): traces each tool call
// and handoff with its agent and time, into the run's own list.
export function recorder(
  trace: TraceEntry[],
  started: number,
  onEntry?: (entry: TraceEntry) => void,
): HookCallback {
  return async (input) => {
    if (
      input.hook_event_name !== "PreToolUse" &&
      input.hook_event_name !== "PostToolUse"
    ) {
      return {};
    }
    const agent = input.agent_type ?? "orchestrator";
    const handoff = input.tool_name === "Agent";
    const subagent = agentType(input.tool_input) ?? "agent";
    const before = input.hook_event_name === "PreToolUse";
    const entry: TraceEntry = {
      at: Date.now() - started,
      agent,
      event: handoff
        ? before
          ? "handoff"
          : "returned"
        : before
          ? "tool"
          : "result",
      tool: handoff ? subagent : input.tool_name,
      detail: before
        ? clip(JSON.stringify(input.tool_input))
        : clip(
            handoff
              ? agentText(input.tool_response)
              : JSON.stringify(input.tool_response),
          ),
    };
    trace.push(entry);
    onEntry?.(entry);
    return {};
  };
}

// The hooks for one run: foreground and guardrail on the Agent tool, and
// record on every tool call before and after it runs. A guardrail's block
// goes into the trace too, with its reason.
export function pipelineHooks(
  trace: TraceEntry[],
  started: number,
  onEntry?: (entry: TraceEntry) => void,
): Partial<Record<HookEvent, HookCallbackMatcher[]>> {
  const record = recorder(trace, started, onEntry);
  const guarded: HookCallback = async (input, toolUseId, options) => {
    const output = await guardrail(input, toolUseId, options);
    if ("decision" in output && output.decision === "block") {
      const entry: TraceEntry = {
        at: Date.now() - started,
        agent: "guardrail",
        event: "blocked",
        tool:
          input.hook_event_name === "PostToolUse"
            ? (agentType(input.tool_input) ?? "agent")
            : "agent",
        detail: clip(output.reason ?? "", 240),
      };
      trace.push(entry);
      onEntry?.(entry);
    }
    return output;
  };
  return {
    PreToolUse: [
      { matcher: "Agent", hooks: [foreground] },
      { hooks: [record] },
    ],
    PostToolUse: [{ matcher: "Agent", hooks: [guarded] }, { hooks: [record] }],
  };
}

export type ExplainEvents = {
  // Each traced tool call and handoff, as it happens.
  trace?(entry: TraceEntry): void;
  // The orchestrator's own words, as they arrive.
  text?(text: string): void;
};

export type Explanation = {
  // Whether the editor approved the reply.
  approved: boolean;
  // The approved reply, or the latest draft with the remaining edits.
  reply: string;
  trace: TraceEntry[];
  // What the run cost in US dollars, as the SDK reports it.
  cost: number;
  // The orchestrator's turns.
  turns: number;
};

// The SDK's query, which tests replace with a scripted run.
export type QueryRun = typeof query;

// The orchestrator's turns, as the Day 11 loop's step limit bounds a run.
export const MAX_TURNS = 24;

// Runs the pipeline on a customer's question. The model, when given,
// overrides every agent's model, so a test can run the whole pipeline on
// Haiku.
export async function explain(
  question: string,
  on: ExplainEvents = {},
  run: QueryRun = query,
  model?: string,
): Promise<Explanation> {
  const trace: TraceEntry[] = [];
  const started = Date.now();
  const agents = model
    ? (Object.fromEntries(
        Object.entries(AGENTS).map(([name, agent]) => [
          name,
          { ...agent, model },
        ]),
      ) as Record<AgentName, AgentDefinition>)
    : AGENTS;

  const messages = run({
    prompt: `The customer's question: ${question}`,
    options: {
      systemPrompt: ORCHESTRATOR_PROMPT,
      agents,
      mcpServers: { [KNOWLEDGE_SERVER]: knowledgeServer() },
      // The orchestrator's one built-in tool; the researcher reaches the
      // knowledge tools through the MCP server.
      tools: ["Agent"],
      allowedTools: ["Agent", ...KNOWLEDGE_TOOL_NAMES],
      permissionMode: "dontAsk",
      hooks: pipelineHooks(trace, started, on.trace),
      maxTurns: MAX_TURNS,
      model: model ?? "sonnet",
      // No settings, CLAUDE.md or session files from the machine.
      settingSources: [],
      persistSession: false,
      // Claude Code signs in as it does on this machine, not with the
      // model key the web app uses.
      env: config.agentSdkEnv,
    },
  });

  let result: SDKResultMessage | undefined;
  for await (const message of messages) {
    if (message.type === "assistant" && message.parent_tool_use_id === null) {
      for (const block of message.message.content) {
        if (block.type === "text" && block.text.trim()) on.text?.(block.text);
      }
    }
    if (message.type === "result") result = message;
  }
  if (!result) throw new Error("The pipeline ended without a result.");
  if (result.subtype !== "success" || result.is_error) {
    const why =
      result.subtype === "success" ? result.result : result.errors.join("; ");
    throw new Error(`The pipeline failed (${result.subtype}): ${why}`);
  }

  const text = result.result.trim();
  const approved = /^APPROVED\b/.test(text);
  const reply = approved ? text.replace(/^APPROVED\s*/, "") : text;
  return {
    approved,
    reply,
    trace,
    cost: result.total_cost_usd,
    turns: result.num_turns,
  };
}
