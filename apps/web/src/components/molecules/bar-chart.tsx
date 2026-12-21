export type ChartPoint = { label: string; value: number };

// Amounts across categories, as horizontal bars measured against the
// largest. Each bar's label and value are text, so they read without the
// bars.
export function BarChart({
  title,
  bars,
  unit,
}: {
  title?: string;
  bars: ChartPoint[];
  unit?: string;
}) {
  const max = Math.max(0, ...bars.map((bar) => bar.value));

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
      {bars.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing to show.</p>
      ) : (
        <ul className="grid gap-2">
          {bars.map((bar, index) => (
            <li
              key={index}
              className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)_auto] items-center gap-3 text-sm"
            >
              <span className="truncate text-muted-foreground">
                {bar.label}
              </span>
              <span className="h-2.5 overflow-hidden rounded-full bg-muted">
                <span
                  className="block h-full rounded-full bg-primary"
                  style={{
                    width: `${max > 0 ? (Math.max(0, bar.value) / max) * 100 : 0}%`,
                  }}
                />
              </span>
              <span className="text-right tabular-nums">
                {bar.value.toLocaleString("en-US")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </figure>
  );
}
