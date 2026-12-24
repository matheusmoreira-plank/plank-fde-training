import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/atoms/card";
import { formatDollars, formatMs, type TraceSummary } from "@/lib/trace-model";

// The window's model calls at a glance: how many, how many failed, what they
// cost, the prompt tokens read from the cache, and the latency.
export function TraceTotals({ totals }: { totals: TraceSummary["totals"] }) {
  const rate = totals.calls === 0 ? 0 : (totals.errors / totals.calls) * 100;
  // A rate that would round to 0.0% still reads as a failure, not as none.
  const shown =
    rate > 0 && rate < 0.05
      ? "<0.1"
      : rate.toFixed(rate > 0 && rate < 10 ? 1 : 0);
  const cards = [
    { label: "Calls", value: totals.calls.toLocaleString("en-US") },
    {
      label: "Failed",
      value: `${totals.errors.toLocaleString("en-US")} (${shown}%)`,
    },
    { label: "Spend", value: formatDollars(totals.dollars) },
    { label: "Cached tokens", value: totals.cached.toLocaleString("en-US") },
    { label: "p50 latency", value: formatMs(totals.p50) },
    { label: "p95 latency", value: formatMs(totals.p95) },
  ];
  return (
    <ul className="grid gap-4 sm:grid-cols-3">
      {cards.map((card) => (
        <li key={card.label}>
          <Card size="sm">
            <CardHeader>
              <CardTitle className="text-sm font-normal text-muted-foreground">
                {card.label}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold tabular-nums">
                {card.value}
              </p>
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  );
}
