import { AsyncLocalStorage } from "node:async_hooks";
import {
  AISDKError,
  APICallError,
  type LanguageModelMiddleware,
  wrapLanguageModel,
} from "ai";
import { io } from "next/cache";
import { query } from "@/lib/db";
import { costOf, type Usage } from "@/lib/providers";
import {
  promptSpend,
  type TraceSummary,
  tenantSpend,
  traceRow,
  traceTotals,
} from "@/lib/trace-model";

// Every model call, recorded once where WorkBot builds the model: chatModel
// returns traced(model), so no call site records anything. Each call is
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

// A failed call's error as its trace keeps it. A provider's API error keeps
// its status and message, which describe the request, not its content. The
// AI SDK's other errors keep their name only, because some quote the reply:
// a JSONParseError holds the text that wasn't JSON, and a TypeValidationError
// the value that didn't fit. A stream's error part, such as Anthropic's
// overloaded_error, is an object with a type and a message.
export function traceError(error: unknown): string {
  if (APICallError.isInstance(error)) {
    return `${error.statusCode ?? "No status"}: ${error.message}`;
  }
  if (AISDKError.isInstance(error)) {
    return `${error.name}, its message left out since it can quote the reply.`;
  }
  if (error instanceof Error) {
    if (error.name === "AbortError") return "Stopped before it ended.";
    return error.message || error.name;
  }
  if (typeof error === "string" && error) return error;
  if (typeof error === "object" && error !== null) {
    const { type, message } = error as { type?: unknown; message?: unknown };
    if (typeof message === "string" && message) {
      return typeof type === "string" ? `${type}: ${message}` : message;
    }
  }
  return "The call failed without a message.";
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

// The call's tokens in the shape the prices take. The input's total counts
// the cache's tokens, read and written.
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
      usage: tokensOf(usage),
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
        await record(context, result.usage, started);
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
        let failure: unknown;
        let recorded = false;
        const settle = async (error?: unknown) => {
          if (recorded) return;
          recorded = true;
          await record(context, usage, started, error ?? failure);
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
              await settle();
              controller.close();
              return;
            }
            const part = next.value;
            if (part.type === "finish") usage = part.usage;
            if (part.type === "error") failure ??= part.error;
            controller.enqueue(part);
          },
          async cancel(reason) {
            await settle(
              reason ?? new Error("The stream was stopped before it ended."),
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
       group by prompt order by prompt`,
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
