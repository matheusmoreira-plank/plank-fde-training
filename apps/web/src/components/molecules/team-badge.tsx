import { Badge } from "@/components/atoms/badge";
import { TEAM_LABELS, type Team } from "@/lib/request-model";

// A team is a category, not a state, so every team gets the quiet outline.
export function TeamBadge({ team }: { team: Team }) {
  return <Badge variant="outline">{TEAM_LABELS[team]}</Badge>;
}
