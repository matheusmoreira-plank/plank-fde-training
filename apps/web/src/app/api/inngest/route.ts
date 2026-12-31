import { serve } from "inngest/next";
import { aeoWatch } from "@/inngest/aeo-watch";
import { inngest } from "@/inngest/client";
import { channelReply } from "@/inngest/channel-reply";
import { deliverEventsJob } from "@/inngest/deliver-events";
import { documentApproval } from "@/inngest/document-approval";
import { reconcile } from "@/inngest/reconcile-tickets";
import { reminders } from "@/inngest/reminders";
import { syncTickets } from "@/inngest/sync-tickets";
import { watch } from "@/inngest/watch";
import { retention } from "@/inngest/retention";

// Inngest's serve route, the one route the SDK writes rather than this
// repository (see ../AGENTS.md). The engine calls it: GET describes the app,
// PUT syncs its functions, and POST runs a function's next step. The engine
// learns of a function only from this list.
export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [
    documentApproval,
    reminders,
    watch,
    syncTickets,
    reconcile,
    retention,
    channelReply,
    deliverEventsJob,
    aeoWatch,
  ],
});
