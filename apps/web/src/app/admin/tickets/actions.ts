"use server";

import { refresh } from "next/cache";
import type { ActionButtonState } from "@/components/molecules/action-button";
import { githubConnect, githubEnabled } from "@/lib/github";
import { unauthorized, withMcp } from "@/lib/mcp";
import { mapPeople, mapSenders } from "@/lib/contacts";
import {
  mapRequests,
  type Pull,
  PullRunning,
  pullTickets,
} from "@/lib/tickets";

// Syncs the copy now, as the sync does every 15 minutes: it maps the
// requests and the documents' senders, pulls the ticketing system's
// changes on a read-only connection, and maps the people on the issues,
// then refreshes the page. A refused
// token is said as such, since its fix is a new token, not a retry.
export async function syncNow(): Promise<ActionButtonState> {
  if (!githubEnabled()) {
    return {
      error:
        "No ticketing system is configured: set GITHUB_TOKEN, and GITHUB_REPO as owner/name.",
    };
  }
  // WorkBot's own rows first, so a pull that fails leaves them mapped.
  try {
    await mapRequests();
    await mapSenders();
  } catch (cause) {
    return {
      error: `WorkBot couldn't map its requests and documents: ${cause instanceof Error ? cause.message : String(cause)}`,
    };
  }
  let pull: Pull;
  try {
    pull = await withMcp(
      () => githubConnect({ readOnly: true }),
      (mcp) => pullTickets(mcp),
    );
  } catch (cause) {
    // The requests were mapped, so the page shows them, the pull failed or
    // not, and the message tells the 2 apart.
    refresh();
    if (cause instanceof PullRunning) {
      return {
        error:
          "A pull is already running, by the schedule or another person: the requests are up to date, and reloading the page in a minute shows the issues' changes.",
      };
    }
    return {
      error: unauthorized(cause)
        ? "GitHub refused the token, which may have expired: the issues stay as they were until GITHUB_TOKEN is replaced, and the requests are up to date."
        : `The requests are up to date, but WorkBot couldn't pull the issues: ${cause instanceof Error ? cause.message : String(cause)}`,
    };
  }
  try {
    await mapPeople();
  } catch (cause) {
    refresh();
    return {
      error: `The tickets were pulled, but WorkBot couldn't map the people on them: ${cause instanceof Error ? cause.message : String(cause)}`,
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
