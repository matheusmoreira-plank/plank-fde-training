# Agent frameworks: the comparison

Day 23 built the Day 11 research agent 3 times: on LangGraph.js, on the
Claude Agent SDK and on the OpenAI Agents SDK
(`apps/web/src/lib/frameworks/`). All 3 shared a baseline:

- the 4 tools (`web_search`, `read_url`, `save_finding` and `write_report`,
  in `tools.ts`);
- the research instructions;
- the model, Haiku 5.5;
- the limit of 20 model calls.

Each was then built the way its framework is meant to be used, so the runs
compare 3 implementations, not the frameworks alone. LangGraph.js plans in
a node of its own and writes in another. The Claude Agent SDK runs one agent
on the instructions as they are. The OpenAI Agents SDK splits the work
between a Researcher, whose instructions add the handoff, and a Writer with
its own short prompt. Those shapes account for part of the differences in
calls, tokens and time.

`pnpm frameworks` ran each on the 5 topics in
`apps/web/content/eval/topics.json` on 2026-12-28. With no Brave key,
`web_search` searched the knowledge base. Every row is priced with `costOf`,
at the prices in `src/lib/providers.ts`.

## The 15 runs

| Framework         | Topic             | Seconds | Tool calls | Tokens in | Tokens out | Dollars | Findings | Report |
| ----------------- | ----------------- | ------- | ---------- | --------- | ---------- | ------- | -------- | ------ |
| LangGraph.js      | refunds           | 15.8    | 11         | 24,491    | 2,866      | 0.0039  | 4        | yes    |
| LangGraph.js      | vendor-onboarding | 24.1    | 20         | 44,850    | 5,748      | 0.0074  | 9        | yes    |
| LangGraph.js      | supplier-invoices | 23.7    | 20         | 46,545    | 5,116      | 0.0072  | 10       | yes    |
| LangGraph.js      | chargebacks       | 17.6    | 13         | 28,520    | 3,255      | 0.0045  | 6        | yes    |
| LangGraph.js      | travel-expenses   | 13.4    | 9          | 20,250    | 2,425      | 0.0032  | 3        | yes    |
| Claude Agent SDK  | refunds           | 12.9    | 10         | 27,205    | 2,296      | 0.0020  | 4        | yes    |
| Claude Agent SDK  | vendor-onboarding | 18.9    | 17         | 30,763    | 4,532      | 0.0036  | 11       | yes    |
| Claude Agent SDK  | supplier-invoices | 16.9    | 13         | 36,537    | 3,616      | 0.0031  | 7        | yes    |
| Claude Agent SDK  | chargebacks       | 12.3    | 11         | 25,982    | 2,545      | 0.0023  | 6        | yes    |
| Claude Agent SDK  | travel-expenses   | 11.6    | 11         | 24,237    | 2,213      | 0.0020  | 6        | yes    |
| OpenAI Agents SDK | refunds           | 8.6     | 10         | 17,150    | 1,261      | 0.0023  | 4        | yes    |
| OpenAI Agents SDK | vendor-onboarding | 14.6    | 15         | 20,690    | 2,817      | 0.0035  | 9        | yes    |
| OpenAI Agents SDK | supplier-invoices | 11.3    | 12         | 18,539    | 2,088      | 0.0029  | 7        | yes    |
| OpenAI Agents SDK | chargebacks       | 11.3    | 10         | 16,679    | 1,787      | 0.0026  | 5        | yes    |
| OpenAI Agents SDK | travel-expenses   | 10.4    | 10         | 14,482    | 1,386      | 0.0021  | 5        | yes    |

The totals for each framework's 5 runs, with the model calls and cached tokens
from `/admin/traces`:

| Framework         | Seconds a run | Model calls | Tool calls | Tokens in | Of them cached | Tokens out | Dollars | Findings |
| ----------------- | ------------- | ----------- | ---------- | --------- | -------------- | ---------- | ------- | -------- |
| LangGraph.js      | 19            | 39          | 73         | 164,656   | 0              | 19,410     | 0.0262  | 32       |
| Claude Agent SDK  | 15            | 26          | 62         | 144,724   | 108,370        | 15,202     | 0.0131  | 34       |
| OpenAI Agents SDK | 11            | 25          | 57         | 87,540    | 0              | 9,339      | 0.0134  | 30       |

Every run wrote a sourced report, with 3 to 11 findings. The time and the
tokens vary more between topics than between frameworks. Vendor onboarding
and supplier invoices read the most on every framework.

- **LangGraph.js** cost twice as much as the other 2. It made half as many
  calls again: a plan node, a separate write node, and a research turn for
  each round of tools. None of its calls used the prompt cache.
- **The Claude Agent SDK** read three quarters of its input, 108,370 of
  144,724 tokens, from Anthropic's cache, at a tenth of the price. Its own
  total for the 5 runs, $0.0154, is higher than the meter's, because Claude
  Code writes its cache for an hour. Those writes cost $0.20 a million, where
  the meter charges the 5-minute $0.125.
- **The OpenAI Agents SDK** sent the fewest tokens. Its Writer starts from a
  history with the Researcher's thinking taken out.

## What each made easier, and harder

**LangGraph.js** (`langgraph.ts`, 695 lines):

- **Easier:**
  - A run survives a kill. It continues from its last node, with the state
    checkpointed in the Postgres WorkBot already runs.
  - The graph is code that a scripted model drives, so 16 offline tests cover
    resumes, limits and locks.
  - The nodes call the model through the AI SDK, so each call is traced and
    priced as everywhere else.
- **Harder:**
  - Making the resume safe was most of the work, and took 14 review rounds:
    - checkpoints saved before the next node starts;
    - a done marker, since an empty `next` doesn't prove a thread finished;
    - cut-off calls counted on resume;
    - a lock per thread, kept alive, checked at every write.
  - One gap is left: closing it would need a fencing token in the
    checkpointer's own SQL.
  - Anthropic's signed thinking breaks when a node changes the tool list, so
    the write node strips it.

**Claude Agent SDK** (`claude.ts`, 475 lines):

- **Easier:**
  - The least loop to write: the SDK owns the loop, the context and the cache.
  - A PreToolUse hook sees every tool call.
- **Harder:**
  - The SDK calls the model itself, past WorkBot's traced models, so its tracing
    had to be rebuilt by hand, over 16 review rounds:
    - each call's usage from the stream's events;
    - retries, refusals, aborted and broken streams, and fallback models, each
      on its own call.
  - Claude Code's side calls stay out of the traces.
  - Without `strictMcpConfig`, the SDK took the machine's own MCP servers into
    every call: 145,000 tokens in a run instead of 27,000.
  - Its usage is billed to the Claude Code sign-in, not the model key.

**OpenAI Agents SDK** (`openai.ts`, 288 lines):

- **Easier:**
  - Handoffs and guardrails are primitives. A guardrail refuses a question
    outside the research desk's remit before any model call, and a Writer has
    only `write_report`.
  - It was the fastest, and sent the fewest tokens.
- **Harder:**
  - On Anthropic it runs through a beta adapter:
    - thinking carried across a handoff needs an input filter;
    - a tool list that changes mid-run voids the signatures;
    - its tool calls are counted in an AI SDK middleware.
  - Its own tracing goes to OpenAI, so it is off.
  - The remit guardrail reads words, not meaning.

## The choice

WorkBot keeps its own agent loop (`src/lib/agent.ts`, 210 lines with its
limits) for its agents, and takes none of the 3 frameworks as a new
dependency. The Claude Agent SDK stays on the reply pipeline (D8), where
parity with Claude Code's hooks and permissions matters. The OpenAI Agents
SDK's handoff and guardrail are patterns to copy into the loop. WorkBot
runs on Anthropic models, and the adapter for them is beta. The decision is
D15 in `brain/architecture/decisions.md`.

The 2 reasons that decided it:

1. **What the frameworks won on, the loop can take cheaply.** The Claude
   Agent SDK was cheap because of the prompt cache. The loop doesn't set
   Anthropic's cache control yet, but it takes the same provider option the
   web chat already sets on its system prompt. A handoff or a guardrail is a
   few lines of code in the loop.
2. **What LangGraph.js adds, Inngest already does, and each framework had to
   be taught WorkBot's rules.** Inngest (D11) already provides durable steps
   and a pause for a person. Every framework needed its own tracing and
   pricing work. That took 30 review rounds across the 2 pull requests, most
   of them on LangGraph's checkpoints and on the Claude Agent SDK's traces.
   2 gaps are still named, not closed: LangGraph's fencing token, and Claude
   Code's side calls.

**When to revisit:** an agent whose control flow is a real graph, with
branches and loops the model decides at run time, that must resume from the
last node it finished. A node cut off runs again, as an Inngest step does,
but LangGraph.js checkpoints the graph's state at every node, where
Inngest's steps are a sequence written in code. That is LangGraph.js's
case, with its checkpointer on WorkBot's Postgres.
