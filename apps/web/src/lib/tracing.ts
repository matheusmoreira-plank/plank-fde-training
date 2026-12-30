import { AsyncLocalStorage } from "node:async_hooks";
import {
  APICallError,
  type LanguageModelMiddleware,
  wrapLanguageModel,
} from "ai";
import { io } from "next/cache";
import { z } from "zod";
import { query } from "@/lib/db";
import { costOf, UnansweredError, type Usage } from "@/lib/providers";
import { redact } from "@/lib/redact";
import {
  type Failover,
  failover,
  TENANTS,
  promptSpend,
  type TraceSpend,
  type TraceSummary,
  tenantSpend,
  traceRow,
  traceSpend,
  traceTotals,
} from "@/lib/trace-model";

// Every model call, recorded once where WorkBot builds the model: aiModel in
// src/lib/routing.ts returns traced(model), so no call site records anything. Each call is
// charged to the tenant and named by the purpose that withTrace set at the
// top of its request, and priced from the lists in src/lib/providers.ts. A
// call outside any withTrace isn't recorded, so a terminal program that reads
// one file, such as pnpm extract, opens no database. A trace keeps the model,
// tokens, dollars, time and failure, never the prompt or the reply, so the
// table holds no personal data. Langfuse would take the same records through
// the AI SDK's telemetry; this is the one seam where they leave the call.

export type TraceContext = {
  // Who the call's cost is charged to (TENANTS in src/lib/trace-model.ts, or
  // a visitor's id).
  tenant: string;
  // What it was for, such as chat or document-approval/extract.
  name: string;
  // The prompt version it ran on, such as workbot/system@2.
  prompt?: string;
};

const storage = new AsyncLocalStorage<TraceContext>();

// Runs fn with the trace context, which every model call awaited inside it
// reads, a stream's later steps included. An inner withTrace replaces it for
// its own calls, as the chat's memory extraction does.
export function withTrace<T>(context: TraceContext, fn: () => T): T {
  return storage.run(context, fn);
}

// The context the caller runs in, to pass on to work that runs later, such as
// a task after the response.
export function currentTrace(): TraceContext | undefined {
  return storage.getStore();
}

export type TraceInput = {
  tenant: string;
  name: string;
  prompt?: string;
  model: string;
  usage: Usage;
  // Null for a call timed only with others.
  ms: number | null;
  // What went wrong, for a failed call: what it threw, which traceError
  // reduces to a message that holds no content.
  error?: unknown;
};

// The longest error kept, as the table's check allows.
const MAX_ERROR = 1000;

// The type an API's error body names, such as Anthropic's overloaded_error
// or OpenAI's rate_limit_exceeded.
function errorType(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const { type, code, error } = body as {
    type?: unknown;
    code?: unknown;
    error?: unknown;
  };
  const inner = errorType(error);
  if (inner) return inner;
  if (typeof type === "string" && type !== "error") return type;
  return typeof code === "string" ? code : undefined;
}

function apiError(status: unknown, body: unknown): string {
  const type = errorType(body);
  return `API error ${typeof status === "number" ? status : "without a status"}${type ? ` (${type})` : ""}`;
}

// The kind of a rehearsed outage's error (src/lib/routing.ts), so its trace
// reads as one.
export const SIMULATED_OUTAGE = "simulated_outage";

// The errors of a call the chain never hands on, as its trace keeps them:
// an abort, and a reply that finished with an error rather than throwing
// one. The failovers leave them out.
const STOPPED = "Stopped before it ended.";
const ERROR_FINISH = "The model stopped with an error.";

// A failed call's error as its trace keeps it: what kind of failure it was,
// never a message, because an SDK's message can quote the reply. The AI
// SDK's JSONParseError holds the text that wasn't JSON, its
// TypeValidationError the value that didn't fit, and Anthropic's SDK wraps a
// parse failure with the same text. So an API error keeps its status and the
// type its body names, an abort says so, and any other error keeps its class
// and its network code, such as ECONNRESET. A declined reply keeps the
// message WorkBot wrote for it.
export function traceError(error: unknown): string {
  return redact(kindOf(error));
}

// What traceError keeps, before personal data and secrets in it are
// replaced by labels (src/lib/redact.ts): a declined reply's message is
// WorkBot's own text, which may quote what it sent.
function kindOf(error: unknown): string {
  // A rehearsed outage (src/lib/routing.ts) keeps its message, which names
  // the model, as WorkBot wrote it.
  if (
    APICallError.isInstance(error) &&
    (error.data as { type?: unknown } | undefined)?.type === SIMULATED_OUTAGE
  ) {
    return error.message;
  }
  if (APICallError.isInstance(error)) {
    return apiError(error.statusCode, error.data);
  }
  if (error instanceof UnansweredError && error.cause === undefined) {
    return error.message;
  }
  if (error instanceof Error) {
    // The provider SDKs' own API errors, which the terminal's loops throw.
    const { status, error: body } = error as {
      status?: unknown;
      error?: unknown;
    };
    if (typeof status === "number") return apiError(status, body ?? error);
    if (error.name === "AbortError") return STOPPED;
    const code = (error.cause as { code?: unknown } | undefined)?.code;
    return typeof code === "string" ? `${error.name} (${code})` : error.name;
  }
  // A stream's error part, such as Anthropic's { type: "overloaded_error" }.
  return errorType(error) ?? "The call failed without a known kind.";
}

// Writes one trace. It never throws: a trace that can't be written is logged,
// and the call it describes goes on.
export async function recordTrace(input: TraceInput): Promise<void> {
  try {
    await query(
      `insert into traces (tenant, name, prompt, model, input, output, cached,
         dollars, ms, ok, error)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        input.tenant.slice(0, 200),
        input.name.slice(0, 200),
        input.prompt ?? null,
        input.model,
        input.usage.inputTokens,
        input.usage.outputTokens,
        input.usage.cacheReadTokens ?? 0,
        costOf(input.model, input.usage),
        input.ms === null ? null : Math.round(input.ms),
        input.error === undefined,
        input.error === undefined
          ? null
          : traceError(input.error).slice(0, MAX_ERROR),
      ],
    );
  } catch (error) {
    console.error("WorkBot couldn't record a model call's trace:", error);
  }
}

type GenerateResult = Awaited<
  ReturnType<NonNullable<LanguageModelMiddleware["wrapGenerate"]>>
>;
type StreamResult = Awaited<
  ReturnType<NonNullable<LanguageModelMiddleware["wrapStream"]>>
>;
type StreamPart =
  StreamResult["stream"] extends ReadableStream<infer Part> ? Part : never;
type ModelUsage = GenerateResult["usage"];
type FinishReason = GenerateResult["finishReason"];

// A call that returned without an answer, which the provider reports as its
// finish reason rather than an error: Anthropic's refusal comes back as
// content-filter. Its tokens were billed, and its trace is a failure.
function unanswered(reason: FinishReason | undefined) {
  if (reason?.unified === "content-filter") {
    return new UnansweredError(
      `The model declined to answer (${reason.raw ?? "content filter"}).`,
      [],
    );
  }
  if (reason?.unified === "error") {
    return new UnansweredError(ERROR_FINISH, []);
  }
  // A stream whose connection ended before it completed, as OpenAI's
  // adapter reports it.
  if (reason?.unified === "interrupted") {
    return new UnansweredError("The stream was interrupted.", []);
  }
  return undefined;
}

// The call's tokens in the shape the prices take. The input's total counts
// the cache's tokens, read and written.
// What a call that failed before it answered still used, as an API error
// can report it: OpenAI's adapter fails a stream whose first frame is
// response.failed with that frame as the error's data, the failed
// response's usage in it. Nothing for any other error.
function usageInError(error: unknown): Usage | undefined {
  if (!APICallError.isInstance(error)) return undefined;
  const frame = error.data as
    | {
        response?: {
          usage?: {
            input_tokens?: unknown;
            output_tokens?: unknown;
            input_tokens_details?: {
              cached_tokens?: unknown;
              cache_write_tokens?: unknown;
            };
          };
        };
      }
    | undefined;
  const used = frame?.response?.usage;
  if (typeof used?.input_tokens !== "number") return undefined;
  const count = (value: unknown) => (typeof value === "number" ? value : 0);
  return {
    inputTokens: used.input_tokens,
    outputTokens: count(used.output_tokens),
    cacheReadTokens: count(used.input_tokens_details?.cached_tokens),
    cacheWriteTokens: count(used.input_tokens_details?.cache_write_tokens),
  };
}

function tokensOf(usage: ModelUsage | undefined): Usage {
  return {
    inputTokens: usage?.inputTokens.total ?? 0,
    outputTokens: usage?.outputTokens.total ?? 0,
    cacheReadTokens: usage?.inputTokens.cacheRead ?? 0,
    cacheWriteTokens: usage?.inputTokens.cacheWrite ?? 0,
  };
}

type Model = Parameters<typeof wrapLanguageModel>[0]["model"];

// The model, recording each call and stream it makes. The context is read
// when a call starts, since a stream's last part can arrive after its request
// has returned. A call made where no withTrace ran, such as a later step the
// SDK starts from the stream's reader, falls back to the context the model was
// built in.
export function traced(model: Model): ReturnType<typeof wrapLanguageModel> {
  const built = storage.getStore();
  const contextNow = () => storage.getStore() ?? built;
  const record = async (
    context: TraceContext | undefined,
    usage: ModelUsage | undefined,
    started: number,
    failure?: unknown,
  ) => {
    if (!context) return;
    await recordTrace({
      ...context,
      model: model.modelId,
      usage: (usage === undefined && usageInError(failure)) || tokensOf(usage),
      ms: performance.now() - started,
      error: failure,
    });
  };

  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      async wrapGenerate({ doGenerate }) {
        const context = contextNow();
        const started = performance.now();
        let result: GenerateResult;
        try {
          result = await doGenerate();
        } catch (error) {
          await record(context, undefined, started, error);
          throw error;
        }
        await record(
          context,
          result.usage,
          started,
          unanswered(result.finishReason),
        );
        return result;
      },
      async wrapStream({ doStream }) {
        const context = contextNow();
        const started = performance.now();
        let streamed: StreamResult;
        try {
          streamed = await doStream();
        } catch (error) {
          await record(context, undefined, started, error);
          throw error;
        }
        // The stream ends in one of 3 ways: it finishes, with its usage on
        // the finish part and any failure on an error part; its source
        // throws; or the reader cancels it. Each records the call once.
        const reader = streamed.stream.getReader();
        let usage: ModelUsage | undefined;
        let finish: FinishReason | undefined;
        let failure: unknown;
        let recorded = false;
        const settle = async (error?: unknown) => {
          if (recorded) return;
          recorded = true;
          await record(
            context,
            usage,
            started,
            error ?? failure ?? unanswered(finish),
          );
        };
        const stream = new ReadableStream<StreamPart>({
          async pull(controller) {
            let next: ReadableStreamReadResult<StreamPart>;
            try {
              next = await reader.read();
            } catch (error) {
              await settle(error);
              controller.error(error);
              return;
            }
            if (next.done) {
              // A stream that ended with no finish part and no error of its
              // own answered nothing, as when the connection dropped: a
              // failed call.
              await settle(
                finish === undefined && failure === undefined
                  ? new UnansweredError(
                      "The stream ended before it finished.",
                      [],
                    )
                  : undefined,
              );
              controller.close();
              return;
            }
            const part = next.value;
            if (part.type === "finish") {
              usage = part.usage;
              finish = part.finishReason;
            }
            if (part.type === "error") failure ??= part.error;
            controller.enqueue(part);
          },
          async cancel(reason) {
            await settle(
              reason ??
                new DOMException(
                  "The reader stopped the stream.",
                  "AbortError",
                ),
            );
            await reader.cancel(reason);
          },
        });
        return { ...streamed, stream };
      },
    },
  });
}

const at = (column: string) =>
  `to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

const LATENCY = `percentile_cont(0.5) within group (order by ms) as p50,
  percentile_cont(0.95) within group (order by ms) as p95`;

// The last hours of model calls: their count, failures, dollars and cached
// tokens, with the median and 95th-percentile latency; the spend by tenant;
// the spend and latency by prompt version; and the latest calls.
export async function traceSummary(
  hours = 24,
  latest = 20,
): Promise<TraceSummary> {
  await io();
  const window = "time > now() - make_interval(hours => $1)";
  const [totals, byTenant, byPrompt, rows] = await Promise.all([
    query(
      `select count(*)::int as calls,
         (count(*) filter (where not ok))::int as errors,
         coalesce(sum(dollars), 0)::float8 as dollars,
         coalesce(sum(cached), 0)::int as cached,
         ${LATENCY}
       from traces where ${window}`,
      [hours],
    ),
    query(
      `select tenant, count(*)::int as calls,
         coalesce(sum(dollars), 0)::float8 as dollars
       from traces where ${window}
       group by tenant order by dollars desc, calls desc, tenant`,
      [hours],
    ),
    query(
      `select prompt, count(*)::int as calls,
         coalesce(sum(dollars), 0)::float8 as dollars, ${LATENCY}
       from traces where ${window} and prompt is not null
       group by prompt
       order by split_part(prompt, '@', 1),
         (split_part(prompt, '@', 2) !~ '^[0-9]{1,9}$'),
         case when split_part(prompt, '@', 2) ~ '^[0-9]{1,9}$'
           then split_part(prompt, '@', 2)::int end,
         prompt`,
      [hours],
    ),
    query(
      `select id, ${at("time")} as time, tenant, name, prompt, model, input,
         output, cached, dollars, ms, ok, error
       from traces where ${window}
       order by time desc, seq desc limit $2`,
      [hours, latest],
    ),
  ]);
  return {
    hours,
    totals: traceTotals.parse(totals[0]),
    byTenant: byTenant.map((row) => tenantSpend.parse(row)),
    byPrompt: byPrompt.map((row) => promptSpend.parse(row)),
    latest: rows.map((row) => traceRow.parse(row)),
  };
}

// The database's clock, which stamps each trace, so a run that reads back its
// own calls starts its window on the clock that dated them.
export async function traceClock(): Promise<Date> {
  await io();
  const [row] = await query(`select ${at("now()")} as now`);
  return new Date(z.object({ now: z.iso.datetime() }).parse(row).now);
}

// The calls under a trace context since a moment: their count, dollars and
// 95th-percentile latency, as pnpm routes reads back each route's bill. The
// context matches by tenant, name and prompt, a context with no prompt
// matching the calls with none, so a judge under its own name isn't on the
// bill of the model it judges.
export async function spend(
  context: TraceContext,
  since: Date,
): Promise<TraceSpend> {
  await io();
  const [row] = await query(
    `select count(*)::int as calls,
       coalesce(sum(dollars), 0)::float8 as dollars,
       percentile_cont(0.95) within group (order by ms) as p95
     from traces
     where tenant = $1 and name = $2 and prompt is not distinct from $3::text
       and time >= $4::timestamptz`,
    [context.tenant, context.name, context.prompt ?? null, since.toISOString()],
  );
  return traceSpend.parse(row);
}

// The last hours' failovers, the latest first: each failed call followed,
// within 2 minutes, by the next call under the same tenant, name and prompt
// on another model, as a chain's fallback does, whether that one answered or
// failed in turn, so every handoff of a 3-model chain shows. The evals' calls are
// left out: pnpm eval and pnpm routes run each model alone, with no
// fallback, so a pair of theirs is 2 runs. The traces keep no link between
// the two, so 2 calls in parallel under one name can pair a failure with a
// call that wasn't its fallback, a whole chain the AI SDK retried after
// every model failed shows its return to the first model as one more
// handoff, and an agent's next step on another model, after a step that
// failed for a passing reason, reads as one too. The query leaves out the
// failures the chain never hands on by their traced error, but that text
// keeps less than the chain's passing() decides on, so a failure of another
// kind it doesn't name, such as a reply that didn't fit its schema, followed
// by the next step on another model, reads as one as well. A chain-attempt
// id on each trace, set when the chain hands a call on, would tell them all
// apart. The terminal chat's turns are left out too: its Session calls the model
// /model picked, with no chain, so a failure and a retry on another model
// are the person's switch.
export async function failovers(
  hours = 24,
  limit = 50,
): Promise<{ failovers: Failover[]; more: boolean }> {
  await io();
  const rows = await query(
    `select ${at("time")} as time, tenant, name, model as "from",
       next_model as "to", error
     from (
       select time, tenant, name, model, ok, error,
         lead(model) over calls as next_model,
         lead(time) over calls as next_time,
         lead(ms) over calls as next_ms
       from traces
       where time > now() - make_interval(hours => $1)
         and tenant <> all($3::text[])
         and not (tenant = $4 and name = 'chat')
       window calls as (
         partition by tenant, name, coalesce(prompt, '') order by time, seq
       )
     ) paired
     where not ok and next_model <> model
       -- A failure the chain never hands on, as traceError writes it: a 4xx
       -- but a 408 or 429, a refusal, a stop, a reply that finished with an
       -- error. What follows it is the next step of the same work, such as
       -- an analyst after its specialist.
       and coalesce(error, '') !~ '^API error 4(?!08|29)[0-9]{2}'
       and coalesce(error, '') !~* 'declined to answer'
       and coalesce(error, '') <> all($5::text[])
       -- From the failure to the next call's start: a trace is written when
       -- its call ends, so a slow fallback's own time doesn't count.
       -- A call that began before the failure, give or take a second of
       -- timing, ran beside it and wasn't its fallback.
       and next_time - make_interval(secs => coalesce(next_ms, 0) / 1000.0)
         - time between interval '-1 second' and interval '2 minutes'
     order by time desc
     limit $2`,
    // One past the limit, to tell a list that was cut from a whole one.
    [
      hours,
      limit + 1,
      [TENANTS.eval, TENANTS.routes],
      TENANTS.terminal,
      [STOPPED, ERROR_FINISH],
    ],
  );
  const parsed = rows.map((row) => failover.parse(row));
  return { failovers: parsed.slice(0, limit), more: parsed.length > limit };
}
