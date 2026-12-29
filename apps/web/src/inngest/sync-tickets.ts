import { cron } from "inngest";
import { inngest } from "@/inngest/client";
import { ticketsSyncRequested } from "@/inngest/events";
import { githubConnect, githubEnabled } from "@/lib/github";
import { withMcp } from "@/lib/mcp";
import { pullTickets } from "@/lib/tickets";

// The tickets' sync: every 15 minutes, and whenever someone asks from
// /admin/tickets, it pulls what changed in the customer's ticketing system
// into the copy (src/lib/tickets.ts). The pull is one step, which the engine
// retries; a token that stays expired fails every run and leaves the copy
// as it was, and /admin/tickets shows how old it is. With no ticketing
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
    // A reader's connection, which can't write.
    return step.run("pull", () =>
      withMcp(
        () => githubConnect({ readOnly: true }),
        (mcp) => pullTickets(mcp),
      ),
    );
  },
);
