import { cn } from "cn";
import type { ChartPoint } from "@/components/molecules/bar-chart";

// The theme's chart colors, dark, mid and light first, so the first three
// slices differ most.
const STROKES = [
  "stroke-chart-5",
  "stroke-chart-2",
  "stroke-chart-1",
  "stroke-chart-3",
  "stroke-chart-4",
];
const SWATCHES = [
  "bg-chart-5",
  "bg-chart-2",
  "bg-chart-1",
  "bg-chart-3",
  "bg-chart-4",
];

// A circle of this radius is 100 long, so a slice's dash is its percentage.
const RADIUS = 15.915;

// Each slice's share of the whole, in percent, and where it starts. Negative
// values count as 0.
export function pieSlices(
  slices: ChartPoint[],
): { percent: number; start: number }[] {
  const total = slices.reduce(
    (sum, slice) => sum + Math.max(0, slice.value),
    0,
  );
  let start = 0;
  return slices.map((slice) => {
    const percent = total > 0 ? (Math.max(0, slice.value) / total) * 100 : 0;
    const share = { percent, start };
    start += percent;
    return share;
  });
}

// How a whole splits into parts, as a ring in SVG with a legend that holds
// each part's value and share.
export function PieChart({
  title,
  slices,
}: {
  title?: string;
  slices: ChartPoint[];
}) {
  const shares = pieSlices(slices);

  return (
    <figure className="grid gap-3">
      {title ? (
        <figcaption className="text-sm font-medium">{title}</figcaption>
      ) : null}
      {shares.every((share) => share.percent === 0) ? (
        <p className="text-sm text-muted-foreground">Nothing to show.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-6">
          <svg
            viewBox="0 0 42 42"
            className="size-32 -rotate-90"
            aria-hidden="true"
          >
            <circle
              cx={21}
              cy={21}
              r={RADIUS}
              fill="none"
              strokeWidth={6}
              className="stroke-muted"
            />
            {shares.map((share, index) =>
              share.percent > 0 ? (
                <circle
                  key={index}
                  cx={21}
                  cy={21}
                  r={RADIUS}
                  fill="none"
                  strokeWidth={6}
                  strokeDasharray={`${share.percent} ${100 - share.percent}`}
                  strokeDashoffset={-share.start}
                  className={STROKES[index % STROKES.length]}
                />
              ) : null,
            )}
          </svg>
          <ul className="grid gap-1.5 text-sm">
            {slices.map((slice, index) => (
              <li key={index} className="flex items-center gap-2">
                <span
                  className={cn(
                    "size-2.5 shrink-0 rounded-sm",
                    SWATCHES[index % SWATCHES.length],
                  )}
                />
                <span>{slice.label}</span>
                <span className="text-muted-foreground tabular-nums">
                  {slice.value.toLocaleString("en-US")} (
                  {Math.round(shares[index].percent)}%)
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </figure>
  );
}
