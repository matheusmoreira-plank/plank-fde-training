import { Badge } from "@/components/atoms/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/atoms/table";
import { FiledAt } from "@/components/molecules/filed-at";
import {
  formatDollars,
  formatMs,
  type TraceRow,
  tenantLabel,
} from "@/lib/trace-model";

// The latest model calls, newest first: who and what each was for, with its
// prompt version and model, its tokens, cost and time, and the error of a
// failed one. A call's details share a cell, so the table fits the admin
// column.
export function TracesTable({ traces }: { traces: readonly TraceRow[] }) {
  if (traces.length === 0) {
    return (
      <div className="flex flex-col items-start gap-2 rounded-xl border border-dashed p-8">
        <p className="font-medium">No model calls in this window</p>
        <p className="text-sm text-muted-foreground">
          Send a chat message, and its call shows up here with its tokens and
          cost.
        </p>
      </div>
    );
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Time (UTC)</TableHead>
          <TableHead>Call</TableHead>
          <TableHead className="text-right">Tokens</TableHead>
          <TableHead className="text-right">Spend</TableHead>
          <TableHead className="text-right">Time</TableHead>
          <TableHead>Result</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {traces.map((trace) => (
          <TableRow key={trace.id} className="align-top">
            <TableCell className="whitespace-nowrap">
              <FiledAt createdAt={trace.time} />
            </TableCell>
            <TableCell className="whitespace-normal">
              <span className="block" title={trace.tenant}>
                {tenantLabel(trace.tenant)}
              </span>
              <span className="block text-xs text-muted-foreground">
                {trace.name}
                {trace.prompt && (
                  <span className="font-mono"> · {trace.prompt}</span>
                )}
              </span>
              <span className="block font-mono text-xs text-muted-foreground">
                {trace.model}
              </span>
            </TableCell>
            <TableCell className="text-right text-xs tabular-nums">
              <span className="block">
                {trace.input.toLocaleString("en-US")} in
              </span>
              <span className="block">
                {trace.output.toLocaleString("en-US")} out
              </span>
              <span className="block text-muted-foreground">
                {trace.cached.toLocaleString("en-US")} cached
              </span>
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {formatDollars(trace.dollars)}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {formatMs(trace.ms)}
            </TableCell>
            <TableCell className="max-w-48 whitespace-normal">
              {trace.ok ? (
                <Badge variant="secondary">OK</Badge>
              ) : (
                <span className="flex flex-col items-start gap-1">
                  <Badge variant="destructive">Failed</Badge>
                  <span className="text-xs break-words text-muted-foreground">
                    {trace.error}
                  </span>
                </span>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
