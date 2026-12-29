import { cron, NonRetriableError } from "inngest";
import { inngest } from "@/inngest/client";
import { ticketsSyncRequested } from "@/inngest/events";
import { githubConnect, githubEnabled } from "@/lib/github";
import { unauthorized, withMcp } from "@/lib/mcp";
import { PullRunning, pullTickets } from "@/lib/tickets";

// The tickets' sync: every 15 minutes, and whenever someone asks from
// /admin/tickets, it pulls what changed in the customer's ticketing system
// into the copy (src/lib/tickets.ts). The pull is one step, which the engine
// retries; a token that stays expired fails every run and leaves the copy
// as it was, and /admin/tickets shows how old it is. One pull of a source
// runs at a time, so a run that finds one running skips. With no ticketing
// system configured, a run does nothing.

export const syncTickets = inngest.createFunction(
  {
    id: "sync-tickets",
    name: "Sync the tickets",
    retries: 3,
    triggers: [cron("*/15 * * * *"), ticketsSyncRequested],
  },
  async ({ step }) => {
    if (!githubEnabled()) {
      return { skipped: "No ticketing system is configured." };
    }
    // A reader's connection, which can't write. A pull already running, as
    // one Sync now started, holds the source, and this run leaves it to it.
    return step.run("pull", async () => {
      try {
        return await withMcp(
          () => githubConnect({ readOnly: true }),
          (mcp) => pullTickets(mcp),
        );
      } catch (error) {
        if (error instanceof PullRunning) return { skipped: error.message };
        // A refused token stays refused until someone replaces it, so the
        // run fails at once rather than asking again.
        if (unauthorized(error)) {
          throw new NonRetriableError(
            "GitHub refused the token, which may have expired: replace GITHUB_TOKEN.",
            { cause: error },
          );
        }
        throw error;
      }
    });
  },
);
