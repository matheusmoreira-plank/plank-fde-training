import Link from "next/link";
import { Button } from "@/components/atoms/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/atoms/table";
import { FiledAt } from "@/components/molecules/filed-at";
import { PriorityBadge } from "@/components/molecules/priority-badge";
import { StatusBadge } from "@/components/molecules/status-badge";
import { TEAM_LABELS, type WorkRequest } from "@/lib/requests";

export type RequestsTableProps = {
  requests: WorkRequest[];
  // The admin overview leaves the filed time out to fit its narrower column.
  showFiledAt?: boolean;
};

export function RequestsTable({
  requests,
  showFiledAt = true,
}: RequestsTableProps) {
  if (requests.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed p-8">
        <p className="font-medium">No requests yet</p>
        <p className="text-sm text-muted-foreground">
          File the first one, and it shows up here.
        </p>
        <Button asChild size="sm">
          <Link href="/requests/new">New request</Link>
        </Button>
      </div>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Title</TableHead>
          <TableHead>Team</TableHead>
          <TableHead>Priority</TableHead>
          <TableHead>Status</TableHead>
          {showFiledAt && (
            <TableHead className="text-right">Filed (UTC)</TableHead>
          )}
        </TableRow>
      </TableHeader>
      <TableBody>
        {requests.map((request) => (
          <TableRow key={request.id}>
            <TableCell className="max-w-64 truncate font-medium">
              <Link
                href={`/requests/${request.id}`}
                className="underline-offset-4 hover:underline"
              >
                {request.title}
              </Link>
            </TableCell>
            <TableCell>{TEAM_LABELS[request.team]}</TableCell>
            <TableCell>
              <PriorityBadge priority={request.priority} />
            </TableCell>
            <TableCell>
              <StatusBadge status={request.status} />
            </TableCell>
            {showFiledAt && (
              <TableCell className="text-right text-muted-foreground">
                <FiledAt createdAt={request.createdAt} />
              </TableCell>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
