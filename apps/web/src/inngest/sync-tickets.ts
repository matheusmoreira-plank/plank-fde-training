import { cron, NonRetriableError } from "inngest";
import { inngest } from "@/inngest/client";
import { ticketsSyncRequested } from "@/inngest/events";
import { githubConnect, githubEnabled, githubRepository } from "@/lib/github";
import { unauthorized, withMcp } from "@/lib/mcp";
import { mapPeople, mapSenders } from "@/lib/contacts";
import {
  mapRequests,
  type Pull,
  PullRunning,
  pulledThisQuarter,
  pullTickets,
  sourceOf,
} from "@/lib/tickets";

// The sync of the one shape (src/lib/unified.ts): every 15 minutes, and
// whenever someone asks from /admin/tickets. 4 steps, each one the engine
// retries. The requests WorkBot filed and the documents' senders are
// mapped first, as they are WorkBot's own rows and need no system, so a
// ticketing system that fails leaves them mapped. Then the pull reads what
// changed in the customer's ticketing system into the copy
// (src/lib/tickets.ts), with no system configured skipping; a token that
// stays expired fails the run there, and /admin/tickets shows how old the
// copy is. One pull or reconciliation of a source runs at a time, so a pull
// that finds one running waits for it, a minute at a time, rather than
// leave the copy 30 minutes behind, and skips only past 5 minutes, when a
// crashed holder's lease has lapsed. Last, the people on the issues in the
// copy are mapped.

const WAIT = "1m";
const MAX_WAITS = 5;

// A pull on a reader's connection, which can't write, or what holds the
// source when a pull or a reconciliation already runs, as one Sync now or
// Reconcile now started.
async function pullOnce(): Promise<Pull | { busy: string }> {
  try {
    return await withMcp(
      () => githubConnect({ readOnly: true }),
      (mcp) => pullTickets(mcp),
    );
  } catch (error) {
    if (error instanceof PullRunning) return { busy: error.message };
    // A refused token stays refused until someone replaces it, so the run
    // fails at once rather than asking again.
    if (unauthorized(error)) {
      throw new NonRetriableError(
        "GitHub refused the token, which may have expired: replace GITHUB_TOKEN.",
        { cause: error },
      );
    }
    throw error;
  }
}

// After a wait, the scheduled pull of a quarter hour another pull has
// served meanwhile, as the night's after its run, is done: a pull asked
// for by name pulls whatever ran.
async function pullUnlessServed(): Promise<
  Pull | { busy: string } | { skipped: string }
> {
  const repository = githubRepository();
  if (repository && (await pulledThisQuarter(sourceOf(repository)))) {
    return {
      skipped: "A pull ran in this quarter hour while this one waited.",
    };
  }
  return pullOnce();
}

export const syncTickets = inngest.createFunction(
  {
    id: "sync-tickets",
    name: "Sync the tickets",
    retries: 3,
    triggers: [cron("*/15 * * * *"), ticketsSyncRequested],
  },
  async ({ event, step }) => {
    const scheduled = event.name !== ticketsSyncRequested.name;
    const requests = await step.run("map-requests", () => mapRequests());
    const senders = await step.run("map-senders", () => mapSenders());
    let pull: Pull | { skipped: string } = {
      skipped: "No ticketing system is configured.",
    };
    for (let wait = 0; githubEnabled(); wait += 1) {
      const result = await step.run(wait === 0 ? "pull" : `pull-${wait}`, () =>
        wait > 0 && scheduled ? pullUnlessServed() : pullOnce(),
      );
      if (!("busy" in result)) {
        pull = result;
        break;
      }
      if (wait === MAX_WAITS) {
        pull = { skipped: result.busy };
        break;
      }
      await step.sleep(`wait-for-source-${wait + 1}`, WAIT);
    }
    const people = await step.run("map-people", () => mapPeople());
    return { requests, senders, pull, people };
  },
);
