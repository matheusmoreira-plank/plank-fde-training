import { FilterLinks } from "@/components/molecules/filter-links";
import {
  STATUSES,
  STATUS_LABELS,
  TEAMS,
  TEAM_LABELS,
  type RequestFilters,
} from "@/lib/request-model";

// The list's address for a set of filters, leaving out the ones not set.
function requestsHref({ team, status }: RequestFilters) {
  const query = new URLSearchParams();
  if (team) query.set("team", team);
  if (status) query.set("status", status);
  const search = query.toString();
  return search ? `/requests?${search}` : "/requests";
}

// One row of links per filter. Each link keeps the other filter, so picking
// a status keeps the chosen team.
export function RequestsFilters({ filters }: { filters: RequestFilters }) {
  return (
    <div className="flex flex-col gap-1">
      <FilterLinks
        label="Filter by team"
        links={[undefined, ...TEAMS].map((team) => ({
          href: requestsHref({ ...filters, team }),
          label: team ? TEAM_LABELS[team] : "All teams",
          active: filters.team === team,
        }))}
      />
      <FilterLinks
        label="Filter by status"
        links={[undefined, ...STATUSES].map((status) => ({
          href: requestsHref({ ...filters, status }),
          label: status ? STATUS_LABELS[status] : "All statuses",
          active: filters.status === status,
        }))}
      />
    </div>
  );
}
