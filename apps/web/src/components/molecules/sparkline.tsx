const WIDTH = 96;
const HEIGHT = 24;
const PAD = 2;

// The points of scores from 0 to 1 in the line's box, oldest at the left.
export function sparkPoints(values: readonly number[]): [number, number][] {
  const step = values.length > 1 ? (WIDTH - 2 * PAD) / (values.length - 1) : 0;
  return values.map((value, index) => [
    values.length > 1 ? PAD + index * step : WIDTH / 2,
    HEIGHT - PAD - Math.min(1, Math.max(0, value)) * (HEIGHT - 2 * PAD),
  ]);
}

// A small line of scores from 0 to 1, the last runs oldest first, with the
// values in its label, so they read without the line.
export function Sparkline({
  values,
  label,
  format = (value) => value.toFixed(2),
}: {
  values: readonly number[];
  label: string;
  // How a value reads in the label, 2 decimals unless the caller's scale
  // needs more.
  format?: (value: number) => string;
}) {
  const points = sparkPoints(values);
  return (
    <svg
      role="img"
      aria-label={`${label}: ${values.map(format).join(", ")}`}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      width={WIDTH}
      height={HEIGHT}
      className="text-primary"
    >
      {points.length > 1 ? (
        <polyline
          points={points.map(([x, y]) => `${x},${y}`).join(" ")}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
        />
      ) : null}
      {points.slice(-1).map(([x, y]) => (
        <circle key="last" cx={x} cy={y} r={2} fill="currentColor" />
      ))}
    </svg>
  );
}
