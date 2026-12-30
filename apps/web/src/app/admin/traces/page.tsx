import { Guarded } from "@/lib/guard";
import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionButton } from "@/components/molecules/action-button";
import { Outbox } from "@/components/organisms/outbox";
import { TraceSpend } from "@/components/organisms/trace-spend";
import { TraceTotals } from "@/components/organisms/trace-totals";
import { TracesTable } from "@/components/organisms/traces-table";
import { runWatch } from "@/app/admin/traces/actions";
import { formatDollars } from "@/lib/trace-model";
import { config } from "@/lib/config";
import { OPS } from "@/lib/inbox-model";
import { listNotifications } from "@/lib/notify";
import { traceSummary } from "@/lib/tracing";

export const metadata: Metadata = { title: "Traces" };

// The window the page sums, in hours.
const HOURS = 24;

function TracesPage() {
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
  const [summary, alerts] = await Promise.all([
    traceSummary(HOURS),
    listNotifications(10, OPS),
  ]);
  return (
    <>
      <TraceTotals totals={summary.totals} />
      <Outbox
        title="Alerts"
        notifications={alerts}
        empty={`No alerts. Every hour WorkBot checks for over 10% of the last hour's model calls failing, across at least 10, and for a day's spend over ${formatDollars(config.alertDailyDollars)}.`}
        actions={
          <ActionButton action={runWatch} label="Check now" busy="Checking…" />
        }
      />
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

// Only for a viewer or above, signed in (src/lib/guard.tsx).
export default function GuardedTracesPage() {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted-foreground">
          Checking who is signed in…
        </p>
      }
    >
      <Guarded role="viewer" path="/admin/traces">
        <TracesPage />
      </Guarded>
    </Suspense>
  );
}
