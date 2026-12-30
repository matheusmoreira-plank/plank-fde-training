# Routing WorkBot's models

Since Day 24, every model call in WorkBot names its task, and one table picks
the model: the routes in
[`apps/web/content/defaults.json`](../apps/web/content/defaults.json), which a
customer's file can override (`src/lib/settings.ts`, Day 29), read by
[`apps/web/src/lib/routing.ts`](../apps/web/src/lib/routing.ts). A route is a
provider and a size, such as `anthropic/small`, and the model ids and prices
stay on the providers' lists in
[`src/lib/providers.ts`](../apps/web/src/lib/providers.ts). This note says
where the 2 providers differ, what the layer over them covers, what a person
sees when a model fails, what `pnpm routes` measured, and why each task is
routed as it is. The decision is D16 in
[`brain/architecture/decisions.md`](../brain/architecture/decisions.md).

## Where the providers differ

The terminal chat calls both providers' SDKs directly, so the wire format
stays visible: `anthropic()` and `openai()` in `src/lib/providers.ts`, about
the same length, side by side.

|                          | Anthropic, the Messages API                                                    | OpenAI, the Responses API                                                                                |
| ------------------------ | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| System prompt            | `system`, beside `messages`                                                    | `instructions`, beside `input`                                                                           |
| A tool call              | A `tool_use` block, after which the model stops with `stop_reason: "tool_use"` | A `function_call` item; the loop ends when a completed response holds none                               |
| A tool result            | A `tool_result` block in the next user message                                 | A `function_call_output` item, after the model's own items are sent back                                 |
| Reasoning between rounds | Kept in the assistant message's blocks                                         | `reasoning` items, sent back encrypted, since nothing is stored at OpenAI (`store: false`)               |
| Streaming                | `content_block_delta` events with a `text_delta`, then the final message       | `response.output_text.delta`, ending in `response.completed`, `response.incomplete` or `.failed`         |
| How a reply ends         | `stop_reason`: `end_turn`, `tool_use`, `max_tokens` or `refusal`, even partway | `status`: `completed` or `incomplete`, with a `failed` response carrying its error code                  |
| Input tokens             | `input_tokens` leaves out the cache; its reads and writes come apart           | `input_tokens` holds the cached ones, counted again in `input_tokens_details`                            |
| Reasoning effort         | `output_config.effort`                                                         | `reasoning.effort`, with other levels                                                                    |
| Tool schemas             | The input schema, as given                                                     | `strict: true` makes the arguments match it                                                              |
| Prompt cache             | Breakpoints the caller sets, priced as a read and a write                      | Automatic on a long prefix; the price list has no cached rate, so WorkBot prices a cached token as input |

How each behaves, its instruction following, refusals and verbosity, is
measured rather than read: the golden set holds escalations and refusals, so
a provider's refusal boundary shows in its chat score.

## The layer

Everything but the terminal chat calls a model through the AI SDK, on a model
`modelFor(task)` gives. `generateText` and `streamText` hide the request
shape, the tool loop and structured output (`Output.object`), which each
provider constrains to the schema with its own strictness, and every stream
comes back as one kind of part. What leaks through:

- **Provider options.** The chat marks its system prompt for Anthropic's
  cache (`providerOptions.anthropic.cacheControl`), and asks OpenAI to store
  nothing and return its reasoning encrypted. Each provider ignores the
  other's options, so the chat sets both.
- **Errors.** A failed call is an `APICallError` with a status, but a stream
  can also fail with an error part that has only a code, such as Anthropic's
  `overloaded_error` or OpenAI's `server_error`. The chain reads both
  (`PASSING_ERRORS` in `providers.ts`).
- **A stream's first parts.** Before any text, the adapters send their own
  parts: metadata, keep-alive pings, raw parts, a block's opening. The chain
  can still hand a call on until the first part that isn't one of those
  (`PREAMBLE` in `routing.ts`), so a new adapter, or a new part in one, may
  need adding there.
- **Model features.** Reasoning effort, the cache's prices and a model's
  context limits stay per model, on its provider's list.

WorkBot calls an SDK directly in 3 places, each on purpose: the terminal chat,
to show the wire; the reply pipeline, which runs on the Claude Agent SDK and
Claude Code's sign-in; and the framework comparison, which measures the
frameworks themselves.

## What a person sees

A route's models form a chain: a call that fails for a passing reason goes to
the next model with the same params, the other size, then the other
provider's, which is left out without its key. The AI SDK retries the whole
chain twice, with backoff, before it gives up.

| What fails                                                  | What WorkBot does                                                             | What the person in the chat sees                                                                          |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| A model is down or overloaded (5xx), before the reply began | The next model of the route takes the call, and both calls are traced         | The answer, a moment later                                                                                |
| A rate limit (429), or a connection that dropped            | The same                                                                      | The answer                                                                                                |
| Every model of the route                                    | 3 tries of the chain, then the stream's error                                 | "WorkBot cannot reach its model right now. Try again in a minute.", with Try again and their message kept |
| A bad request (400) or a bad key (401)                      | No fallback: it would fail on any model. The trace keeps the provider's error | The same sentence                                                                                         |
| A refusal                                                   | Nothing: a refusal is the model's answer                                      | The refusal, as an answer                                                                                 |
| A reply cut off after its first text                        | No switch: another model would start the reply again                          | The text that came, then the sentence                                                                     |

A rehearsal shows each row on a laptop: `OUTAGE=claude-haiku-5-5 pnpm dev`
fails that model's calls with a 503 before the network, traced as "Simulated
outage of claude-haiku-5-5", and `OUTAGE=anthropic` fails the whole provider.
Away from the chat, a route handler answers its error, and a workflow step
retries 3 times before its run fails. Without an OpenAI key, which is the
case locally and on Vercel today, an Anthropic outage leaves no route, and
every task fails as the table's third row says.

## Measured

`pnpm routes --runs 2` on 28 Dec 2026 (run `eae6d21c`), on the live prompt
version, `workbot/system@1`, with no OpenAI key. It cost $1.45, $0.01 of it
judging on Haiku; the judge is Opus since, which adds about $0.50 a run. The
score is the mean over every case and run, the noise how far a case's score
moved between its 2 runs, and the cost per case the route's own calls, the
judge's left out.

| Task    | Route           | Model              | Score  | Noise | Per case | p95   | Calls |
| ------- | --------------- | ------------------ | ------ | ----- | -------- | ----- | ----- |
| chat    | anthropic/small | `claude-haiku-5-5` | 0.99   | ±0.05 | $0.0006  | 3.2 s | 62    |
| chat    | anthropic/large | `claude-opus-5-5`  | 1.00   | ±0.01 | $0.02    | 5.2 s | 64    |
| extract | anthropic/small | `claude-haiku-5-5` | 1.00   | ±0.00 | $0.0006  | 3.6 s | 72    |
| extract | anthropic/large | `claude-opus-5-5`  | 1.00   | ±0.00 | $0.02    | 4.8 s | 72    |
| triage  | anthropic/small | `claude-haiku-5-5` | 0.96   | ±0.00 | $0.0001  | 1.2 s | 24    |
| triage  | anthropic/large | `claude-opus-5-5`  | 1.00   | ±0.00 | $0.0056  | 1.5 s | 24    |
| all 3   | openai/small    | `gpt-6-luna`       | no key |       |          |       |       |
| all 3   | openai/large    | `gpt-6.3-astra`    | no key |       |          |       |       |

- **The chat's judge was Haiku, grading its own answers on the small row.**
  Re-judged by Opus
  (`ROUTES=judge=anthropic/large pnpm routes --task chat --provider anthropic --runs 1`,
  $0.47, $0.26 of it judging), the small model scored 0.97 and the large
  0.94. The order flips, and both gaps, 0.01 and 0.03, are under the ±0.05 a
  case moved between its runs. On the new routes, `pnpm eval` gave the small
  model 0.92 over 2 runs, judged by Opus, for $0.28: the same pair, Haiku
  answering and Opus judging, scored 0.05 lower than in the re-judge, more
  than the gap between the 2 models. The 12 cases sit near the ceiling, so the set can't tell the 2
  models apart.
- **Extraction** got all 93 fields of the 18 documents right on both models,
  in both runs.
- **Triage** lost half a point on one of the 12 messages on the small model,
  the same in both runs.
- **Cost and latency:** the small model costs a thirtieth of the large one per
  case on the chat and extraction, and a fiftieth on triage, and its p95 is
  lower on all 3.
- **Unmeasured:** pages, summaries and reading have no eval yet, so their
  rows follow the nearest measured task. Research was measured on Day 26.

## The routing

| Task      | Routes, in order                               | Measured | Why                                                                                                                                                                                                                                                                                                                                                        |
| --------- | ---------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| chat      | anthropic/small, anthropic/large, openai/small | Yes      | The 2 models scored the same under 2 judges, within the noise, and the small one costs a thirtieth as much and answers 2 seconds sooner at p95. The large stands behind it; revisit the row when the set has cases that tell the 2 apart.                                                                                                                  |
| generate  | anthropic/large, anthropic/small, openai/large | No       | A page is one long spec drawn from the catalog, and the chat's short answers say nothing about it. It stays on the large model, as it runs once for each page a person asks for rather than on every message, until an eval of its own says otherwise.                                                                                                     |
| research  | anthropic/small, anthropic/large, openai/small | Yes      | On the golden set's 18 answer cases, one agent scored 1.00 on both models, at $0.0029 a question on the small one against $0.0988 on the large, and the analyst it replaced, with 2 specialists, $0.0381 (Day 26, the audit in `docs/architecture.md`). The large stands behind it. Every case scored 1.00, so a harder research set could change the row. |
| summarize | anthropic/small, anthropic/large, openai/small | No       | A summary of a history cut to its budget, or of a recording, is fixed-shape work, as extraction is. It follows extraction, which scored 1.00 on the small model.                                                                                                                                                                                           |
| extract   | anthropic/small, anthropic/large, openai/small | Yes      | Both models got every field of the 18 documents right, twice, and the small one costs a thirtieth as much. The large stands behind it for an outage.                                                                                                                                                                                                       |
| triage    | anthropic/small, anthropic/large, openai/small | Yes      | The small model missed half of one message's triage in 12, the same in both runs, at a fiftieth of the large model's price. A person reads each request before acting on it, though a request's page can't change its team or priority yet.                                                                                                                |
| read      | anthropic/small, anthropic/large, openai/small | No       | Reading a page, a frame or a screenshot into a record has extraction's shape, so it follows extraction's measurement.                                                                                                                                                                                                                                      |
| judge     | anthropic/large, anthropic/small, openai/large | No       | The judge scores the chat, which now runs on the small model; on the large one, it doesn't grade its own answers. It runs only in the evals: $0.26 for 24 judgments.                                                                                                                                                                                       |
| analyze   | anthropic/small, anthropic/large, openai/small | Yes      | On 5 questions about a 50,000-row export, both models answered 5 of 5 in SQL, the small one at $0.0005 a question against $0.0243 (Day 31, `docs/documents.md`). The large one spent its extra queries checking the data.                                                                                                                                  |

## What an OpenAI key would change

With `OPENAI_API_KEY` set, `pnpm routes --provider openai` fills the 6 rows
that read "no key", at the same cost as Anthropic's for the small model
(`gpt-6-luna`, $0.10 / $0.50) and twice it for the large (`gpt-6.3-astra`,
$8 / $40). Each task already has an OpenAI route behind its 2 Anthropic ones,
so the key alone turns an Anthropic outage from the sentence into an answer.
No task's first route should move to OpenAI before its rows are measured; a
row that scores the same at a lower cost or p95 would earn it. With the key on
Vercel too, the production chain gains the same third model.

## Not built

- **Hedging**, sending a call to 2 providers and taking the first answer,
  doubles the bill for a latency gain no row here asks for.
- **A timeout per call** would be `abortSignal` on the call.
- **A circuit breaker** would remember a failing model for a while. Fallback
  is per call, not per turn, so a chat turn of 3 steps pays for the failed
  call 3 times: nothing when rehearsed, and the provider's time to refuse when
  real.
- **Open-weight models** would be one more provider behind the AI SDK, and one
  more column in the table; the same evals would say whether a route can use
  one, and the business where it fits, such as data residency or cost at
  volume.
