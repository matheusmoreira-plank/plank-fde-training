import type { ReactNode } from "react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/atoms/card";
import { FiledAt } from "@/components/molecules/filed-at";
import type { CacheSummary } from "@/lib/cache-model";
import {
  type CopyFreshness as Freshness,
  formatLag,
  type PathLag,
} from "@/lib/ticket-model";

const count = (n: number, one: string, many: string) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

// A path's median lag over the day, how many changes it rests on, and
// how many issues the path dropped, which have no lag to measure.
function lagCard(
  label: string,
  lag: PathLag | undefined,
  dropped: number | undefined,
  none: string,
) {
  const drops = dropped
    ? ` It dropped ${count(dropped, "issue", "issues")} too.`
    : "";
  return {
    label,
    value: lag ? formatLag(lag.median) : "–",
    note: lag
      ? `The median over ${count(lag.changes, "change", "changes")} in the last day.${drops}`
      : dropped
        ? `No change to measure in the last day.${drops}`
        : none,
  };
}

type StatCard = { label: string; value: string; note: ReactNode };

// The page cache's last day (src/lib/cache.ts): the share of reads it
// answered fresh, how the reads ended, and the median age of what it
// served, fresh or stale.
function cacheCard(cache: CacheSummary): StatCard {
  if (cache.reads === 0) {
    return {
      label: "Page cache",
      value: "–",
      note: "No page read in the last day; read_url keeps a page an hour.",
    };
  }
  const served =
    cache.medianAge === null
      ? " None came from the cache."
      : ` The median age served was ${formatLag(cache.medianAge)}.`;
  return {
    label: "Page cache",
    // Rounded down, so 100% means every read was a hit, in whole numbers
    // first, as 29 / 100 × 100 is just under 29 in floating point.
    value: `${Math.floor((cache.hits * 100) / cache.reads)}% hits`,
    note: `Over ${count(cache.reads, "read", "reads")} in the last day: ${cache.hits} fresh, ${cache.stale} stale and ${count(cache.misses, "miss", "misses")}.${served}`,
  };
}

// How fresh WorkBot's copies are, at a glance. The ticketing system's, when
// one is configured: its size, how far behind the webhook and the pull left
// it over the last day, each as its changes' median lag, and what the day's
// last reconciliation found. Then the page cache's, whatever the system.
export function CopyFreshness({
  freshness,
  cache,
}: {
  freshness: Freshness | null;
  cache: CacheSummary;
}) {
  const cards = [...(freshness ? copyCards(freshness) : []), cacheCard(cache)];
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      {cards.map((card) => (
        <li key={card.label}>
          <Card size="sm" className="h-full">
            <CardHeader>
              <CardTitle className="text-sm font-normal text-muted-foreground">
                {card.label}
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-1">
              <p className="text-2xl font-semibold tabular-nums">
                {card.value}
              </p>
              <p className="text-xs text-muted-foreground">{card.note}</p>
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  );
}

function copyCards(freshness: Freshness): StatCard[] {
  const { reconciliation } = freshness;
  return [
    {
      label: "The copy",
      value: count(freshness.issues, "issue", "issues"),
      note: `Beside ${count(freshness.requests, "request", "requests")} filed in WorkBot.`,
    },
    lagCard(
      "Lag by webhook",
      freshness.lags.webhook,
      freshness.dropped.webhook,
      "No lag measured for deliveries in the last day.",
    ),
    lagCard(
      "Lag by pull",
      freshness.lags.pull,
      freshness.dropped.pull,
      "No lag measured for pulls in the last day; a backfill measures none.",
    ),
    reconciliation
      ? {
          label: "Reconciliation",
          value: `${reconciliation.missed} missed, ${reconciliation.gone} gone`,
          note: (
            <>
              Across {count(reconciliation.listed, "issue", "issues")}, at{" "}
              <FiledAt createdAt={reconciliation.reconciledAt} /> UTC
              {reconciliation.complete
                ? "."
                : ", in a chain not done yet: the next run reads on."}
            </>
          ),
        }
      : {
          label: "Reconciliation",
          value: "–",
          note: "None in the last day; it runs every night at 04:00 UTC.",
        },
  ];
}
