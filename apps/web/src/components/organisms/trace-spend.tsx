import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/atoms/table";
import {
  formatDollars,
  formatMs,
  type TraceSummary,
  tenantLabel,
} from "@/lib/trace-model";

// Where the window's money went: by tenant, the most first, and by prompt
// version, with each version's latency, to compare an A/B split. The tables
// stack, since the admin column is too narrow for both side by side.
export function TraceSpend({
  byTenant,
  byPrompt,
}: Pick<TraceSummary, "byTenant" | "byPrompt">) {
  return (
    <div className="flex flex-col gap-6">
      <section
        aria-labelledby="spend-by-tenant"
        className="flex flex-col gap-3"
      >
        <h2 id="spend-by-tenant" className="font-medium">
          Spend by tenant
        </h2>
        {byTenant.length === 0 ? (
          <p className="text-sm text-muted-foreground">No calls yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tenant</TableHead>
                <TableHead className="text-right">Calls</TableHead>
                <TableHead className="text-right">Spend</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {byTenant.map((row) => (
                <TableRow key={row.tenant}>
                  <TableCell title={row.tenant}>
                    {tenantLabel(row.tenant)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {row.calls}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatDollars(row.dollars)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
      <section
        aria-labelledby="spend-by-prompt"
        className="flex flex-col gap-3"
      >
        <h2 id="spend-by-prompt" className="font-medium">
          By prompt version
        </h2>
        {byPrompt.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No calls named a prompt yet.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Prompt</TableHead>
                <TableHead className="text-right">Calls</TableHead>
                <TableHead className="text-right">Spend</TableHead>
                <TableHead className="text-right">p50</TableHead>
                <TableHead className="text-right">p95</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {byPrompt.map((row) => (
                <TableRow key={row.prompt}>
                  <TableCell className="font-mono text-xs">
                    {row.prompt}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {row.calls}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatDollars(row.dollars)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatMs(row.p50)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatMs(row.p95)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
    </div>
  );
}
