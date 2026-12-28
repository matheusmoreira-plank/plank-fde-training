import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/atoms/table";
import { FiledAt } from "@/components/molecules/filed-at";
import { type Failover, tenantLabel } from "@/lib/trace-model";

// The day's failovers, the latest first: the call that failed, the model
// it failed on and the one that answered in its place, and why.
export function FailoversTable({
  failovers,
  more = false,
}: {
  failovers: readonly Failover[];
  // Whether the list was cut at its limit, and the day had more.
  more?: boolean;
}) {
  if (failovers.length === 0) {
    return (
      <div className="flex flex-col items-start gap-2 rounded-xl border border-dashed p-8">
        <p className="font-medium">No failovers in the last 24 hours</p>
        <p className="text-sm text-muted-foreground">
          A call a model fails for a passing reason goes to the next model of
          its route, and shows here.
        </p>
      </div>
    );
  }
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Time (UTC)</TableHead>
            <TableHead>Call</TableHead>
            <TableHead>Handed on</TableHead>
            <TableHead>Why</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {failovers.map((failover) => (
            <TableRow
              key={`${failover.time}-${failover.tenant}-${failover.name}`}
            >
              <TableCell>
                <FiledAt createdAt={failover.time} />
              </TableCell>
              <TableCell>
                {tenantLabel(failover.tenant)}{" "}
                <span className="text-muted-foreground">{failover.name}</span>
              </TableCell>
              <TableCell>
                {failover.from} → {failover.to}
              </TableCell>
              <TableCell className="text-muted-foreground">
                {failover.error ?? "—"}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {more ? (
        <p className="text-sm text-muted-foreground">
          These are the latest {failovers.length}; the day had more, which the
          page doesn't list.
        </p>
      ) : null}
    </>
  );
}
