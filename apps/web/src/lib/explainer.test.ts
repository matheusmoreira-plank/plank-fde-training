import type { HookInput } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, test } from "vitest";
import {
  AGENTS,
  explain,
  foreground,
  guardrail,
  hasNumberedEdits,
  KNOWLEDGE_TOOL_NAMES,
  knowledgeServer,
  MAX_TURNS,
  ORCHESTRATOR_PROMPT,
  pipelineHooks,
  type QueryRun,
  recorder,
  type TraceEntry,
  unsourcedFacts,
} from "@/lib/explainer";

const base = { session_id: "s1", transcript_path: "/tmp/t.jsonl", cwd: "/tmp" };
const options = { signal: new AbortController().signal };

function before(
  toolName: string,
  toolInput: object,
  agent?: string,
): HookInput {
  return {
    ...base,
    hook_event_name: "PreToolUse",
    tool_name: toolName,
    tool_input: toolInput,
    tool_use_id: "use-1",
    ...(agent && { agent_type: agent }),
  };
}

// An Agent call that returned: its input names the subagent, and its
// response carries the subagent's text, as the SDK's AgentOutput does.
function returned(subagent: string, text: string): HookInput {
  return {
    ...base,
    hook_event_name: "PostToolUse",
    tool_name: "Agent",
    tool_input: { description: "Run", prompt: "…", subagent_type: subagent },
    tool_response: {
      status: "completed",
      agentId: "a1",
      content: [{ type: "text", text }],
    },
    tool_use_id: "use-1",
  };
}

describe("the agents", () => {
  test("run the researcher on Haiku with the knowledge tools, and the writer and editor on Sonnet with none", () => {
    expect(AGENTS.researcher).toMatchObject({
      model: "haiku",
      tools: [
        "mcp__knowledge__find",
        "mcp__knowledge__ls",
        "mcp__knowledge__cat",
        "mcp__knowledge__grep",
      ],
    });
    expect(AGENTS.writer).toMatchObject({ model: "sonnet", tools: [] });
    expect(AGENTS.editor).toMatchObject({ model: "sonnet", tools: [] });
    expect(AGENTS.researcher.prompt).toContain(
      "end it with its source in brackets",
    );
    expect(AGENTS.editor.prompt).toContain("answer APPROVED alone");
  });

  test("serve the knowledge tools over an in-process MCP server named knowledge", () => {
    const server = knowledgeServer();

    expect(server).toMatchObject({ type: "sdk", name: "knowledge" });
    expect(KNOWLEDGE_TOOL_NAMES).toHaveLength(4);
  });
});

describe("foreground", () => {
  test("sets run_in_background: false on an Agent call", async () => {
    const output = await foreground(
      before("Agent", {
        description: "Research",
        prompt: "Why was my refund late?",
        subagent_type: "researcher",
        run_in_background: true,
      }),
      "use-1",
      options,
    );

    expect(output).toEqual({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "allow",
        updatedInput: {
          description: "Research",
          prompt: "Why was my refund late?",
          subagent_type: "researcher",
          run_in_background: false,
        },
      },
    });
  });

  test("leaves other tools alone", async () => {
    expect(
      await foreground(
        before("mcp__knowledge__read_policy", { slug: "customer-refunds" }),
        "use-1",
        options,
      ),
    ).toEqual({});
  });
});

describe("guardrail", () => {
  test("blocks a researcher's result with an unsourced fact", async () => {
    const output = await guardrail(
      returned(
        "researcher",
        "- Any support agent can approve a refund of up to $500. [content/knowledge/policies/customer-refunds.md]\n- Refunds take 5 to 10 business days to appear.",
      ),
      "use-1",
      options,
    );

    expect(output).toMatchObject({ decision: "block" });
    expect(output).toHaveProperty(
      "reason",
      expect.stringContaining(
        "without a source in brackets: - Refunds take 5 to 10 business days to appear. Run the researcher again",
      ),
    );
  });

  test("lets through a researcher's result whose facts all have sources", async () => {
    expect(
      await guardrail(
        returned(
          "researcher",
          "- Refunds can take 5 to 10 business days to appear. [content/knowledge/policies/customer-refunds.md]",
        ),
        "use-1",
        options,
      ),
    ).toEqual({});
  });

  test("blocks an editor's REVISE without numbered edits", async () => {
    const output = await guardrail(
      returned("editor", "REVISE\nThe tone is a bit off; please fix it."),
      "use-1",
      options,
    );

    expect(output).toMatchObject({ decision: "block" });
    expect(output).toHaveProperty(
      "reason",
      expect.stringContaining("REVISE without numbered edits"),
    );
  });

  test("lets through an editor's REVISE with numbered edits, and an APPROVED", async () => {
    for (const text of [
      'REVISE\n1. Change "2 days" to "2 business days".',
      "APPROVED",
    ]) {
      expect(
        await guardrail(returned("editor", text), "use-1", options),
      ).toEqual({});
    }
  });

  test("leaves the writer and other tools alone", async () => {
    expect(
      await guardrail(
        returned("writer", "- An unsourced bullet."),
        "use-1",
        options,
      ),
    ).toEqual({});
  });
});

describe("record", () => {
  test("traces each handoff and tool call with its agent and time", async () => {
    const trace: TraceEntry[] = [];
    const record = recorder(trace, Date.now() - 1_000);

    await record(
      before("Agent", {
        description: "Research",
        prompt: "Q",
        subagent_type: "researcher",
      }),
      "use-1",
      options,
    );
    await record(
      before(
        "mcp__knowledge__search_knowledge_base",
        { query: "refund" },
        "researcher",
      ),
      "use-2",
      options,
    );
    await record(
      returned("researcher", "- A fact. [source]"),
      "use-1",
      options,
    );

    expect(
      trace.map(({ agent, event, tool }) => ({ agent, event, tool })),
    ).toEqual([
      { agent: "orchestrator", event: "handoff", tool: "researcher" },
      {
        agent: "researcher",
        event: "tool",
        tool: "mcp__knowledge__search_knowledge_base",
      },
      { agent: "orchestrator", event: "returned", tool: "researcher" },
    ]);
    expect(trace[0].at).toBeGreaterThanOrEqual(1_000);
    expect(trace[2].detail).toBe("- A fact. [source]");
  });
});

describe("pipelineHooks", () => {
  test("traces a guardrail's block with its reason", async () => {
    const trace: TraceEntry[] = [];
    const hooks = pipelineHooks(trace, Date.now());
    const [guarded] = hooks.PostToolUse?.[0].hooks ?? [];

    const output = await guarded(
      returned("researcher", "- An unsourced fact."),
      "use-1",
      options,
    );

    expect(output).toMatchObject({ decision: "block" });
    expect(trace).toEqual([
      expect.objectContaining({
        agent: "guardrail",
        event: "blocked",
        tool: "researcher",
        detail: expect.stringContaining("without a source in brackets"),
      }),
    ]);
  });
});

describe("unsourcedFacts and hasNumberedEdits", () => {
  test("find fact lines without a bracketed source", () => {
    expect(
      unsourcedFacts(
        "Intro line.\n- Sourced. [a.md]\n* Unsourced.\n- Also sourced [b.md].",
      ),
    ).toEqual(["* Unsourced."]);
  });

  test("check numbered fact lines too, and ignore prose", () => {
    expect(
      unsourcedFacts(
        "1. Unsourced.\n2. Sourced [a.md]\n3) Also unsourced\nProse 4. here.",
      ),
    ).toEqual(["1. Unsourced.", "3) Also unsourced"]);
  });

  test("find numbered edits", () => {
    expect(hasNumberedEdits("REVISE\n1. Fix it.")).toBe(true);
    expect(hasNumberedEdits("REVISE\n2) Fix it.")).toBe(true);
    expect(hasNumberedEdits("REVISE\nFix it.")).toBe(false);
  });
});

describe("explain", () => {
  type Params = Parameters<QueryRun>[0];

  // A scripted run in place of the SDK's query: it fires the hooks for each
  // handoff, as the SDK would around each Agent call, then yields the
  // orchestrator's words and the result.
  function scripted(
    result: Record<string, unknown>,
    handoffs: [string, string][] = [],
  ) {
    const seen: Params[] = [];
    const run = ((params: Params) => {
      seen.push(params);
      const hooks = params.options?.hooks;
      async function* messages() {
        for (const [subagent, text] of handoffs) {
          for (const matcher of hooks?.PreToolUse ?? []) {
            for (const hook of matcher.hooks) {
              await hook(
                before("Agent", {
                  description: "Run",
                  prompt: "…",
                  subagent_type: subagent,
                }),
                "use-1",
                options,
              );
            }
          }
          for (const matcher of hooks?.PostToolUse ?? []) {
            for (const hook of matcher.hooks) {
              await hook(returned(subagent, text), "use-1", options);
            }
          }
        }
        yield {
          type: "assistant",
          parent_tool_use_id: null,
          message: {
            content: [
              { type: "text", text: "I'll start with the researcher." },
            ],
          },
        };
        yield { type: "result", ...result };
      }
      return messages();
    }) as unknown as QueryRun;
    return { run, seen };
  }

  const success = {
    subtype: "success",
    is_error: false,
    num_turns: 6,
    total_cost_usd: 0.29,
  };

  test("returns an approved reply, with the trace, cost and turns", async () => {
    const { run, seen } = scripted(
      {
        ...success,
        result:
          "APPROVED\n\nRefunds can take 5 to 10 business days to appear on your card.",
      },
      [
        [
          "researcher",
          "- Refunds can take 5 to 10 business days to appear. [content/knowledge/policies/customer-refunds.md]",
        ],
        [
          "writer",
          "Refunds can take 5 to 10 business days to appear on your card.",
        ],
        ["editor", "APPROVED"],
      ],
    );
    const texts: string[] = [];

    const result = await explain(
      "My refund hasn't reached my card after 4 days.",
      { text: (text) => texts.push(text) },
      run,
    );

    expect(result).toMatchObject({
      approved: true,
      reply: "Refunds can take 5 to 10 business days to appear on your card.",
      cost: 0.29,
      turns: 6,
    });
    expect(
      result.trace
        .filter((entry) => entry.event === "handoff")
        .map((entry) => entry.tool),
    ).toEqual(["researcher", "writer", "editor"]);
    expect(texts).toEqual(["I'll start with the researcher."]);

    const [{ prompt, options: given }] = seen;
    expect(prompt).toBe(
      "The customer's question: My refund hasn't reached my card after 4 days.",
    );
    expect(given).toMatchObject({
      systemPrompt: ORCHESTRATOR_PROMPT,
      maxTurns: MAX_TURNS,
      model: "sonnet",
      tools: ["Agent"],
      agents: AGENTS,
    });
    expect(Object.keys(given?.mcpServers ?? {})).toEqual(["knowledge"]);
    // Claude Code signs in as it does on the machine, without the model key.
    expect(given?.env).not.toHaveProperty("ANTHROPIC_API_KEY");
    expect(given?.env).toHaveProperty("PATH");
  });

  test("returns a reply not approved, with the draft and the remaining edits", async () => {
    const text =
      'NOT APPROVED\n\nYour refund is on its way.\n\nRemaining edits:\n1. Say "5 to 10 business days".';
    const { run } = scripted({ ...success, result: text });

    const result = await explain("Where is my refund?", {}, run);

    expect(result.approved).toBe(false);
    expect(result.reply).toBe(text);
  });

  test("fails when the run ends in an error, or without a result", async () => {
    const { run } = scripted({
      subtype: "error_max_turns",
      is_error: true,
      num_turns: 24,
      total_cost_usd: 0.5,
      errors: ["Reached the maximum number of turns."],
    });

    await expect(explain("Where is my refund?", {}, run)).rejects.toThrow(
      "The pipeline failed (error_max_turns): Reached the maximum number of turns.",
    );
    const empty = (() => (async function* () {})()) as unknown as QueryRun;
    await expect(explain("Where is my refund?", {}, empty)).rejects.toThrow(
      "The pipeline ended without a result.",
    );
  });

  test("runs every agent on the model given", async () => {
    const { run, seen } = scripted({ ...success, result: "APPROVED\n\nOK." });

    await explain("Where is my refund?", {}, run, "haiku");

    const given = seen[0].options;
    expect(given?.model).toBe("haiku");
    expect(
      Object.values(given?.agents ?? {}).map((agent) => agent.model),
    ).toEqual(["haiku", "haiku", "haiku"]);
  });
});
