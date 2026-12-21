import type { HookInput } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, test } from "vitest";
import {
  AGENTS,
  foreground,
  guardrail,
  hasNumberedEdits,
  KNOWLEDGE_TOOL_NAMES,
  knowledgeServer,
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
        "mcp__knowledge__search_knowledge_base",
        "mcp__knowledge__read_policy",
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
    expect(KNOWLEDGE_TOOL_NAMES).toHaveLength(2);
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
        "- Any support agent can approve a refund of up to $500. [content/policies/customer-refunds.md]\n- Refunds take 5 to 10 business days to appear.",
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
          "- Refunds can take 5 to 10 business days to appear. [content/policies/customer-refunds.md]",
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

describe("unsourcedFacts and hasNumberedEdits", () => {
  test("find fact lines without a bracketed source", () => {
    expect(
      unsourcedFacts(
        "Intro line.\n- Sourced. [a.md]\n* Unsourced.\n- Also sourced [b.md].",
      ),
    ).toEqual(["* Unsourced."]);
  });

  test("find numbered edits", () => {
    expect(hasNumberedEdits("REVISE\n1. Fix it.")).toBe(true);
    expect(hasNumberedEdits("REVISE\n2) Fix it.")).toBe(true);
    expect(hasNumberedEdits("REVISE\nFix it.")).toBe(false);
  });
});
