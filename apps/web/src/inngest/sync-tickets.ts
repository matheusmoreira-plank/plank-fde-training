import { cron, NonRetriableError } from "inngest";
import { inngest } from "@/inngest/client";
import { ticketsSyncRequested } from "@/inngest/events";
import { githubConnect, githubEnabled } from "@/lib/github";
import { unauthorized, withMcp } from "@/lib/mcp";
import { mapContacts } from "@/lib/contacts";
import { mapRequests, PullRunning, pullTickets } from "@/lib/tickets";

// The sync of the one shape (src/lib/unified.ts): every 15 minutes, and
// whenever someone asks from /admin/tickets. 3 steps, each one the engine
// retries. The requests WorkBot filed are mapped first, as they are
// WorkBot's own rows and need no system. Then the pull reads what changed
// in the customer's ticketing system into the copy (src/lib/tickets.ts),
// with no system configured skipping; a token that stays expired fails the
// run there, and /admin/tickets shows how old the copy is. One pull of a
// source runs at a time, so a pull that finds one running skips. Last, the
// contacts are mapped, the documents' senders and the people on the
// issues the pull brought.

export const syncTickets = inngest.createFunction(
  {
    id: "sync-tickets",
    name: "Sync the tickets",
    retries: 3,
    triggers: [cron("*/15 * * * *"), ticketsSyncRequested],
  },
  async ({ step }) => {
    const requests = await step.run("map-requests", () => mapRequests());
    const pull = githubEnabled()
      ? // A reader's connection, which can't write. A pull already running,
        // as one Sync now started, holds the source, and this one leaves it.
        await step.run("pull", async () => {
          try {
            return await withMcp(
              () => githubConnect({ readOnly: true }),
              (mcp) => pullTickets(mcp),
            );
          } catch (error) {
            if (error instanceof PullRunning) {
              return { skipped: error.message };
            }
            // A refused token stays refused until someone replaces it, so
            // the run fails at once rather than asking again.
            if (unauthorized(error)) {
              throw new NonRetriableError(
                "GitHub refused the token, which may have expired: replace GITHUB_TOKEN.",
                { cause: error },
              );
            }
            throw error;
          }
        })
      : { skipped: "No ticketing system is configured." };
    const contacts = await step.run("map-contacts", () => mapContacts());
    return { requests, pull, contacts };
  },
);
