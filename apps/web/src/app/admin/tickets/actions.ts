"use server";

import { refresh } from "next/cache";
import type { ActionButtonState } from "@/components/molecules/action-button";
import { githubConnect, githubEnabled } from "@/lib/github";
import { unauthorized, withMcp } from "@/lib/mcp";
import { mapContacts } from "@/lib/contacts";
import {
  mapRequests,
  type Pull,
  PullRunning,
  pullTickets,
} from "@/lib/tickets";

// Syncs the copy now, as the sync does every 15 minutes: it maps the
// requests, pulls the ticketing system's changes on a read-only
// connection, and maps the contacts, then refreshes the page. A refused
// token is said as such, since its fix is a new token, not a retry.
export async function syncNow(): Promise<ActionButtonState> {
  if (!githubEnabled()) {
    return {
      error:
        "No ticketing system is configured: set GITHUB_TOKEN, and GITHUB_REPO as owner/name.",
    };
  }
  let pull: Pull;
  try {
    await mapRequests();
    pull = await withMcp(
      () => githubConnect({ readOnly: true }),
      (mcp) => pullTickets(mcp),
    );
  } catch (cause) {
    if (cause instanceof PullRunning) {
      return {
        error:
          "A pull is already running, by the schedule or another person: reload the page in a minute to see its changes.",
      };
    }
    return {
      error: unauthorized(cause)
        ? "GitHub refused the token, which may have expired: the copy stays as it was until GITHUB_TOKEN is replaced."
        : `WorkBot couldn't pull the tickets: ${cause instanceof Error ? cause.message : String(cause)}`,
    };
  }
  try {
    await mapContacts();
  } catch (cause) {
    refresh();
    return {
      error: `The tickets were pulled, but WorkBot couldn't map the contacts: ${cause instanceof Error ? cause.message : String(cause)}`,
    };
  }
  refresh();
  const { pulled, complete } = pull;
  // A pull stops at its page or time limit, and the next reads on.
  const rest = complete
    ? ""
    : " More remain, and the next pull reads on from where this one stopped.";
  // The pull is done and refresh() shows it, so no at: it would set the
  // button's auto-refresh polling for changes still to come.
  return {
    done: `Pulled ${pulled} ${pulled === 1 ? "change" : "changes"} from the ticketing system.${rest}`,
  };
}
