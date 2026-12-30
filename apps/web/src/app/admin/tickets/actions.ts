"use server";

import { requireUser } from "@/lib/auth";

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
  type Reconciliation,
  reconcileTickets,
} from "@/lib/tickets";

const NO_SYSTEM =
  "No ticketing system is configured: set GITHUB_TOKEN, and GITHUB_REPO as owner/name.";

const messageOf = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause);

// Syncs the copy now, as the sync does every 15 minutes: it maps the
// requests and the documents' senders, pulls the ticketing system's
// changes on a read-only connection, and maps the people on the issues,
// then refreshes the page. A refused
// token is said as such, since its fix is a new token, not a retry.
export async function syncNow(): Promise<ActionButtonState> {
  await requireUser("agent");
  if (!githubEnabled()) return { error: NO_SYSTEM };
  // WorkBot's own rows first, so a pull that fails leaves them mapped.
  try {
    await mapRequests();
    await mapSenders();
  } catch (cause) {
    return {
      error: `WorkBot couldn't map its requests and documents: ${messageOf(cause)}`,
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
        : `The requests are up to date, but WorkBot couldn't pull the issues: ${messageOf(cause)}`,
    };
  }
  try {
    await mapPeople();
  } catch (cause) {
    refresh();
    return {
      error: `The tickets were pulled, but WorkBot couldn't map the people on them: ${messageOf(cause)}`,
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

// Reconciles the copy now, as the night does (src/lib/tickets.ts): it reads
// every issue on a read-only connection, fixes each row the copy missed,
// drops each GitHub no longer lists, and refreshes the page.
export async function reconcileNow(): Promise<ActionButtonState> {
  await requireUser("agent");
  if (!githubEnabled()) return { error: NO_SYSTEM };
  let found: Reconciliation;
  // The budget counts from here, the connection's time in it.
  const startedAt = Date.now();
  try {
    found = await withMcp(
      () => githubConnect({ readOnly: true }),
      (mcp) => reconcileTickets(mcp, undefined, { startedAt }),
    );
  } catch (cause) {
    if (cause instanceof PullRunning) {
      return {
        error:
          "A pull is running, by the schedule or another person: reconcile again in a minute.",
      };
    }
    // A run keeps each page as it reads it, so one that failed past its
    // first may have fixed rows already: the page shows them, and the
    // next run reads on.
    refresh();
    return {
      error: unauthorized(cause)
        ? "GitHub refused the token, which may have expired: the reconciliation keeps what it fixed before, and reads on once GITHUB_TOKEN is replaced."
        : `WorkBot couldn't finish reconciling the tickets: ${messageOf(cause)}. What it fixed before stays, and the next run reads on.`,
    };
  }
  refresh();
  const rest = found.complete
    ? ""
    : " The chain isn't done: the next run reads on from where this one stopped.";
  const read = `Read ${found.listed} ${found.listed === 1 ? "issue" : "issues"}`;
  if (found.backfill) {
    return {
      done: `${read} into the copy, which no pull nor reconciliation had filled yet, so an issue it lacked isn't counted as missed: ${found.missed} missed and ${found.gone} gone, now fixed.${rest}`,
    };
  }
  return {
    done:
      found.missed + found.gone === 0
        ? `${read}: the copy matched them.${rest}`
        : `${read}: ${found.missed} missed and ${found.gone} gone, now fixed.${rest}`,
  };
}
