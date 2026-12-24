import Link from "next/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/atoms/table";
import { CalendarDate } from "@/components/molecules/calendar-date";
import type { PolicySummary } from "@/lib/policies";
import { TEAM_LABELS } from "@/lib/request-model";

export function PoliciesTable({ policies }: { policies: PolicySummary[] }) {
  if (policies.length === 0) {
    return (
      <div className="flex flex-col items-start gap-2 rounded-xl border border-dashed p-8">
        <p className="font-medium">No policies yet</p>
        <p className="text-sm text-muted-foreground">
          Add a policy to the folder, and it shows up here.
        </p>
      </div>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Policy</TableHead>
          <TableHead>Owner</TableHead>
          <TableHead className="text-right">Updated</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {policies.map((policy) => (
          <TableRow key={policy.slug}>
            <TableCell className="font-medium">
              <Link
                href={`/policies/${policy.slug}`}
                className="underline-offset-4 hover:underline"
              >
                {policy.title}
              </Link>
            </TableCell>
            <TableCell>{TEAM_LABELS[policy.owner]}</TableCell>
            <TableCell className="text-right text-muted-foreground">
              <CalendarDate date={policy.updated} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
