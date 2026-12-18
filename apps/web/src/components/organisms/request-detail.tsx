import { FiledAt } from "@/components/molecules/filed-at";
import { PriorityBadge } from "@/components/molecules/priority-badge";
import { StatusBadge } from "@/components/molecules/status-badge";
import { TeamBadge } from "@/components/molecules/team-badge";
import type { WorkRequest } from "@/lib/request-model";

export function RequestDetail({ request }: { request: WorkRequest }) {
  return (
    <article className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <TeamBadge team={request.team} />
          <PriorityBadge priority={request.priority} />
          <StatusBadge status={request.status} />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight break-words">
          {request.title}
        </h1>
        <p className="text-sm text-muted-foreground">
          Filed <FiledAt createdAt={request.createdAt} /> UTC
        </p>
      </div>
      {/* Details are free text, so the line breaks the filer typed stay. */}
      {request.details ? (
        <p className="break-words whitespace-pre-line">{request.details}</p>
      ) : (
        <p className="text-muted-foreground">No details given.</p>
      )}
    </article>
  );
}
