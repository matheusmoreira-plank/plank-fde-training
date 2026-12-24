import type { Metadata } from "next";
import { Suspense } from "react";
import { TraceSpend } from "@/components/organisms/trace-spend";
import { TraceTotals } from "@/components/organisms/trace-totals";
import { TracesTable } from "@/components/organisms/traces-table";
import { traceSummary } from "@/lib/tracing";

export const metadata: Metadata = { title: "Traces" };

// The window the page sums, in hours.
const HOURS = 24;

export default function TracesPage() {
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Traces</h1>
        <p className="text-sm text-muted-foreground">
          Every model call of the last {HOURS} hours, with its tokens, cost and
          time, by who it served and the prompt version it ran on. The traces
          keep no prompts or replies.
        </p>
      </div>
      {/* Each call adds a row, so the summary renders at request time and the
          static shell holds the fallback. */}
      <Suspense
        fallback={<p className="text-muted-foreground">Loading the traces…</p>}
      >
        <Traces />
      </Suspense>
    </>
  );
}

async function Traces() {
  const summary = await traceSummary(HOURS);
  return (
    <>
      <TraceTotals totals={summary.totals} />
      <TraceSpend byTenant={summary.byTenant} byPrompt={summary.byPrompt} />
      <section aria-labelledby="latest-calls" className="flex flex-col gap-3">
        <h2 id="latest-calls" className="font-medium">
          Latest calls
        </h2>
        <TracesTable traces={summary.latest} />
      </section>
    </>
  );
}
