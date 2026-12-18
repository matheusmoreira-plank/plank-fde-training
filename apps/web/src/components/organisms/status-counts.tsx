import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/atoms/card";
import { StatusBadge } from "@/components/molecules/status-badge";
import { STATUSES, type Status } from "@/lib/request-model";

export function StatusCounts({ counts }: { counts: Record<Status, number> }) {
  return (
    <ul className="grid gap-4 sm:grid-cols-3">
      {STATUSES.map((status) => (
        <li key={status}>
          <Card size="sm">
            <CardHeader>
              <CardTitle>
                <StatusBadge status={status} />
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-3xl font-semibold tabular-nums">
                {counts[status]}
              </p>
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  );
}
