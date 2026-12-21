import type { ChartPoint } from "@/components/molecules/bar-chart";

const WIDTH = 320;
const HEIGHT = 120;
const PAD = 8;

// The points' positions in the chart's box, from 0 at the bottom to the
// largest value at the top, spread evenly from left to right.
export function linePoints(points: ChartPoint[]): [number, number][] {
  const max = Math.max(0, ...points.map((point) => point.value));
  const min = Math.min(0, ...points.map((point) => point.value));
  const span = max - min || 1;
  const step = points.length > 1 ? (WIDTH - 2 * PAD) / (points.length - 1) : 0;
  return points.map((point, index) => [
    points.length > 1 ? PAD + index * step : WIDTH / 2,
    HEIGHT - PAD - ((point.value - min) / span) * (HEIGHT - 2 * PAD),
  ]);
}

// An amount over ordered steps, as a line in SVG. The points are listed as
// text under it, so the values read without the line.
export function LineChart({
  title,
  points,
  unit,
}: {
  title?: string;
  points: ChartPoint[];
  unit?: string;
}) {
  const positions = linePoints(points);

  return (
    <figure className="grid gap-3">
      {title ? (
        <figcaption className="text-sm font-medium">
          {title}
          {unit ? (
            <span className="font-normal text-muted-foreground">
              {" · "}
              {unit}
            </span>
          ) : null}
        </figcaption>
      ) : null}
      {points.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing to show.</p>
      ) : (
        <>
          <svg
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            className="h-auto w-full overflow-visible"
            aria-hidden="true"
          >
            <line
              x1={PAD}
              x2={WIDTH - PAD}
              y1={HEIGHT - PAD}
              y2={HEIGHT - PAD}
              className="stroke-border"
            />
            <polyline
              points={positions.map(([x, y]) => `${x},${y}`).join(" ")}
              fill="none"
              strokeWidth={2}
              strokeLinejoin="round"
              className="stroke-primary"
            />
            {positions.map(([x, y], index) => (
              <circle
                key={index}
                cx={x}
                cy={y}
                r={3}
                className="fill-primary"
              />
            ))}
          </svg>
          <ol className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {points.map((point, index) => (
              <li key={index}>
                {point.label}{" "}
                <span className="text-foreground tabular-nums">
                  {point.value.toLocaleString("en-US")}
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
    </figure>
  );
}
