import { FiledAt } from "@/components/molecules/filed-at";
import { Markdown } from "@/components/molecules/markdown";
import { PendingButton } from "@/components/molecules/pending-button";
import type { Report } from "@/lib/report-model";

export type RequestResearchProps = {
  // The latest report on the request, if anyone has investigated it.
  report?: Report;
  // Runs the research analyst on the request and saves its report.
  action: () => Promise<void>;
};

// A run costs less than a cent or a few cents, so small figures keep 4
// decimals.
function dollars(amount: number): string {
  return `$${amount.toFixed(amount >= 1 ? 2 : 4)}`;
}

// The request page's Research section: the latest report, with when it was
// written, how many findings it rests on and what it cost, and the button
// that runs the analyst. The report is the model's Markdown, which the
// Markdown molecule renders without raw HTML.
export function RequestResearch({ report, action }: RequestResearchProps) {
  return (
    <section
      aria-labelledby="research"
      className="flex flex-col gap-4 border-t pt-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 id="research" className="text-lg font-semibold tracking-tight">
            Research
          </h2>
          {report && (
            <p className="text-sm text-muted-foreground">
              <FiledAt createdAt={report.createdAt} /> UTC ·{" "}
              {report.findings.length}{" "}
              {report.findings.length === 1 ? "finding" : "findings"} ·{" "}
              {dollars(report.dollars)}
            </p>
          )}
        </div>
        <form action={action}>
          <PendingButton type="submit" variant="outline" busy="Investigating…">
            {report ? "Investigate again" : "Investigate"}
          </PendingButton>
        </form>
      </div>
      {report ? (
        <Markdown>{report.report}</Markdown>
      ) : (
        <p className="text-muted-foreground">
          No report yet. Investigate runs WorkBot&apos;s research analyst on
          this request: it reads the FAQ and the policies, and the web for what
          they don&apos;t cover, then writes a report with a source for every
          fact. A run takes up to a few minutes.
        </p>
      )}
    </section>
  );
}
