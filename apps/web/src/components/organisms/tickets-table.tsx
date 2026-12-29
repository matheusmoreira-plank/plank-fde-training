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
import { TeamBadge } from "@/components/molecules/team-badge";
import { TEAM_LABELS, type Team } from "@/lib/request-model";
import { type TicketSummary, TICKET_STATE_LABELS } from "@/lib/ticket-model";
import { WORKBOT } from "@/lib/unified";

// A ticket as its source names it: an issue by its number, a request
// WorkBot filed by the start of its id.
function nameOf(ticket: TicketSummary): string {
  return ticket.source === WORKBOT
    ? `Request ${ticket.key.slice(0, 8)}`
    : `#${ticket.key}`;
}

// A team the configuration has, which its badge can name.
function isTeam(team: string): team is Team {
  return Object.hasOwn(TEAM_LABELS, team);
}

// The copy of the customer's tickets, the latest change first: each with its
// name in its source, which opens it there, its title and labels, its state,
// the team that owns it, who it is assigned to and when its source last
// changed it. total is how many the copy holds, so a table of its newest
// says it shows a part.
export function TicketsTable({
  tickets,
  total = tickets.length,
}: {
  tickets: readonly TicketSummary[];
  total?: number;
}) {
  if (tickets.length === 0) {
    return (
      <div className="flex flex-col items-start gap-2 rounded-xl border border-dashed p-8">
        <p className="font-medium">No tickets in the copy yet</p>
        <p className="text-sm text-muted-foreground">
          Sync now pulls the ticketing system&apos;s issues into it, and the
          sync does it every 15 minutes.
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {total > tickets.length && (
        <p className="text-sm text-muted-foreground">
          The newest {tickets.length.toLocaleString("en-US")} of{" "}
          {total.toLocaleString("en-US")} tickets in the copy.
        </p>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Ticket</TableHead>
            <TableHead>Title</TableHead>
            <TableHead>State</TableHead>
            <TableHead>Team</TableHead>
            <TableHead>Assignee</TableHead>
            <TableHead>Changed (UTC)</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {tickets.map((ticket) => (
            <TableRow key={ticket.id} className="align-top">
              <TableCell className="whitespace-nowrap">
                <a
                  href={ticket.link}
                  className="font-mono text-sm underline-offset-4 hover:underline"
                  target="_blank"
                  rel="noreferrer"
                >
                  {nameOf(ticket)}
                </a>
              </TableCell>
              <TableCell className="whitespace-normal">
                <span className="block">{ticket.title}</span>
                {ticket.labels.length > 0 && (
                  <span className="mt-1 flex flex-wrap gap-1">
                    {ticket.labels.map((label) => (
                      <Badge key={label} variant="outline">
                        {label}
                      </Badge>
                    ))}
                  </span>
                )}
              </TableCell>
              <TableCell>
                <Badge
                  variant={ticket.state === "open" ? "default" : "secondary"}
                >
                  {TICKET_STATE_LABELS[ticket.state]}
                </Badge>
              </TableCell>
              <TableCell>
                {ticket.team && isTeam(ticket.team) ? (
                  <TeamBadge team={ticket.team} />
                ) : (
                  <span className="text-sm text-muted-foreground">
                    {ticket.team ?? "Unrouted"}
                  </span>
                )}
              </TableCell>
              <TableCell className="text-sm text-muted-foreground">
                {ticket.assignee ?? "No one"}
              </TableCell>
              <TableCell className="whitespace-nowrap">
                <FiledAt createdAt={ticket.updatedAt} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
