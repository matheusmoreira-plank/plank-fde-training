import { CalendarDate } from "@/components/molecules/calendar-date";
import { Markdown } from "@/components/molecules/markdown";
import type { Policy } from "@/lib/policies";
import { TEAM_LABELS } from "@/lib/request-model";

export function PolicyArticle({ policy }: { policy: Policy }) {
  return (
    <article className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">
          {TEAM_LABELS[policy.owner]} · updated{" "}
          <CalendarDate date={policy.updated} />
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">
          {policy.title}
        </h1>
      </header>
      <Markdown>{policy.body}</Markdown>
    </article>
  );
}
