import { cron, NonRetriableError } from "inngest";
import { inngest } from "@/inngest/client";
import { ticketsReconcileRequested } from "@/inngest/events";
import { githubConnect, githubEnabled } from "@/lib/github";
import { unauthorized, withMcp } from "@/lib/mcp";
import {
  PullRunning,
  type Reconciliation,
  reconcileTickets,
} from "@/lib/tickets";

// The nightly reconciliation (src/lib/tickets.ts), at 04:00 UTC, and
// whenever someone asks: each step is a run, which reads every issue
// GitHub lists on a reader's connection, fixes each row the copy had older
// or lacked, and drops each GitHub no longer has, logging both as drift,
// until it stops at its time limit; the next step reads on, until the
// chain ends, so a repository too big for one run is reconciled in one
// night. With no ticketing system it skips. A pull holds the source for a
// minute or 2, so one running fails the step for the engine to try again
// later, rather than skip the night; a token that stays refused fails the
// run at once.

// The most runs a night takes, each up to 2 minutes of reading.
const MAX_RUNS = 20;

export const reconcile = inngest.createFunction(
  {
    id: "reconcile-tickets",
    name: "Reconcile the tickets",
    retries: 3,
    triggers: [cron("0 4 * * *"), ticketsReconcileRequested],
  },
  async ({ step }) => {
    if (!githubEnabled()) {
      return { skipped: "No ticketing system is configured." };
    }
    let found: Reconciliation | undefined;
    for (let run = 1; run <= MAX_RUNS && !found?.complete; run += 1) {
      found = await step.run(`reconcile-${run}`, () => reconcileOnce());
    }
    return found;
  },
);

// One run of the reconciliation on a reader's connection.
async function reconcileOnce(): Promise<Reconciliation> {
  try {
    return await withMcp(
      () => githubConnect({ readOnly: true }),
      (mcp) => reconcileTickets(mcp),
    );
  } catch (error) {
    if (unauthorized(error)) {
      throw new NonRetriableError(
        "GitHub refused the token, which may have expired: replace GITHUB_TOKEN.",
        { cause: error },
      );
    }
    if (error instanceof PullRunning) {
      throw new Error(
        `${error.message} The reconciliation runs once it ends.`,
        { cause: error },
      );
    }
    throw error;
  }
}
