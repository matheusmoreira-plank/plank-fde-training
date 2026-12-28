import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/atoms/card";
import type { FleetNumbers as Numbers } from "@/lib/eval-model";

const orDash = (value: number | null, unit = "") =>
  value === null ? "—" : `${value}${unit}`;

// The fleet's run at a glance (Day 22): what merged, how fast, what was
// reverted, how long a brief took to merge, and the checks after batches.
export function FleetNumbers({ numbers }: { numbers: Numbers }) {
  const cards = [
    {
      label: "Merged",
      value: `${numbers.merged} of ${numbers.total}`,
      detail: `${numbers.local} local, ${numbers.cloud} cloud`,
    },
    {
      label: "Merges an hour",
      value: orDash(numbers.perHour),
      detail: `over ${orDash(numbers.spanMinutes, " min")}`,
    },
    {
      label: "Reverts",
      value: String(numbers.reverts),
      detail: `${orDash(numbers.revertRate, "%")} of merges`,
    },
    {
      label: "Brief to merge",
      value: orDash(numbers.medianMinutes, " min"),
      detail: `median; p90 ${orDash(numbers.p90Minutes, " min")}`,
    },
    {
      label: "Checks after a batch",
      value: `${numbers.checksPassed} of ${numbers.checks}`,
      detail: "passed",
    },
    {
      label: "Reviews",
      value: String(numbers.reviews),
      detail: `${numbers.fixes} second sessions`,
    },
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
              <p className="text-sm text-muted-foreground">{card.detail}</p>
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  );
}
