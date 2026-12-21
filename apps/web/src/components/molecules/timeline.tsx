import { cn } from "cn";

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

export type TimelineItem = {
  date: string;
  title: string;
  detail?: string;
  tone?: Tone;
};

const DOTS: Record<Tone, string> = {
  neutral: "bg-muted-foreground",
  info: "bg-chart-3",
  success: "bg-primary",
  warning: "bg-chart-2",
  danger: "bg-destructive",
};

// Events in the order given, each a dot on a line with its date, title and
// detail.
export function Timeline({ items }: { items: TimelineItem[] }) {
  if (items.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing to show.</p>;
  }

  return (
    <ol className="grid">
      {items.map((item, index) => (
        <li key={index} className="relative grid gap-0.5 pb-5 pl-6 last:pb-0">
          {index < items.length - 1 ? (
            <span className="absolute top-3 bottom-0 left-[4.5px] w-px bg-border" />
          ) : null}
          <span
            className={cn(
              "absolute top-1.5 left-0 size-2.5 rounded-full",
              DOTS[item.tone ?? "neutral"],
            )}
          />
          <span className="text-xs text-muted-foreground">{item.date}</span>
          <span className="text-sm font-medium">{item.title}</span>
          {item.detail ? (
            <span className="text-sm text-muted-foreground">{item.detail}</span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
