import { cron, NonRetriableError } from "inngest";
import { inngest } from "@/inngest/client";
import { ticketsReconcileRequested } from "@/inngest/events";
import { githubConnect, githubEnabled } from "@/lib/github";
import { unauthorized, withMcp } from "@/lib/mcp";
import {
  lastSync,
  PullRunning,
  pullTickets,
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

// How many new runs a night starts to read on, each of up to MAX_RUNS, so
// a chain that gets no further, as one whose saved cursor GitHub refuses
// in every run, stops for the night rather than start runs forever: the
// next night reads on from its place.
const MAX_READ_ONS = 4;

// How often the scheduled pull runs (src/inngest/sync-tickets.ts), on the
// quarter hours of UTC. It waits for a run that holds the source, but the
// night's runs follow each other with no gap it can count on: after each
// of its runs, the night pulls itself when no pull has run since the
// quarter hour began, so a night, long or not, keeps the copy's 15
// minutes.
const PULL_EVERY_MS = 15 * 60_000;

// How long the night waits for a pull that holds the source, a minute or
// 2 of reading, and how many times, past the lease's 5 minutes.
const WAIT = "2m";
const MAX_WAITS = 5;

export const reconcile = inngest.createFunction(
  {
    id: "reconcile-tickets",
    name: "Reconcile the tickets",
    retries: 3,
    triggers: [cron("0 4 * * *"), ticketsReconcileRequested],
  },
  async ({ event, step }) => {
    const readOns =
      event.name === ticketsReconcileRequested.name
        ? (event.data.readOns ?? 0)
        : 0;
    if (!githubEnabled()) {
      return { skipped: "No ticketing system is configured." };
    }
    let found: Reconciliation | undefined;
    let runs = 0;
    let waits = 0;
    for (let step_ = 1; runs < MAX_RUNS && !found?.complete; step_ += 1) {
      const result = await step.run(`reconcile-${step_}`, () =>
        reconcileOnce(),
      );
      if ("busy" in result) {
        // A pull holds the source: the night waits for it, rather than
        // spend the engine's retries while it runs.
        waits += 1;
        if (waits > MAX_WAITS) {
          throw new NonRetriableError(
            `${result.busy} The reconciliation waited ${MAX_WAITS} times, and the next night reads again.`,
          );
        }
        await step.sleep(`wait-for-pull-${waits}`, WAIT);
        continue;
      }
      runs += 1;
      found = result;
      // After each run, the last too, as the night may have made the
      // scheduled pull of its own minute skip.
      await step.run(`pull-${runs}`, () => pullIfDue(result.source));
    }
    // A repository too big for a night's runs: a new run, started by its
    // event, reads on from the chain's place, rather than the night end
    // as done with the chain unfinished, up to MAX_READ_ONS times.
    if (found && !found.complete && readOns < MAX_READ_ONS) {
      await step.sendEvent(
        "read-on",
        ticketsReconcileRequested.create({ readOns: readOns + 1 }),
      );
    }
    return found;
  },
);

// The scheduled pull, after one of the night's runs, when none has run
// since the quarter hour began; a pull that fails says why, and leaves the
// night to read on, as the next scheduled one tries again.
async function pullIfDue(
  source: string,
): Promise<{ pulled: number } | { skipped: string }> {
  const last = await lastSync(source);
  const quarter = Math.floor(Date.now() / PULL_EVERY_MS) * PULL_EVERY_MS;
  if (last && Date.parse(last.pulledAt) >= quarter) {
    return { skipped: "A pull ran in this quarter hour." };
  }
  try {
    const { pulled } = await withMcp(
      () => githubConnect({ readOnly: true }),
      (mcp) => pullTickets(mcp),
    );
    return { pulled };
  } catch (error) {
    return {
      skipped: `The pull failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

// One run of the reconciliation on a reader's connection, or what holds
// the source when a pull does.
async function reconcileOnce(): Promise<Reconciliation | { busy: string }> {
  // The budget counts from here, the connection's time in it.
  const startedAt = Date.now();
  try {
    return await withMcp(
      () => githubConnect({ readOnly: true }),
      (mcp) => reconcileTickets(mcp, undefined, { startedAt }),
    );
  } catch (error) {
    if (unauthorized(error)) {
      throw new NonRetriableError(
        "GitHub refused the token, which may have expired: replace GITHUB_TOKEN.",
        { cause: error },
      );
    }
    if (error instanceof PullRunning) return { busy: error.message };
    throw error;
  }
}
