import { cron } from "inngest";
import { inngest } from "@/inngest/client";
import { eventsDeliverRequested } from "@/inngest/events";
import { CONSUMERS, deliverEvents } from "@/lib/events";

// Delivers the domain events to each consumer (src/lib/events.ts), every 5
// minutes and on demand (Deliver now on /admin/jobs), one run at a time,
// so 2 deliveries never read the same position together. A consumer's step
// reads its pending events in order; one that fails an event leaves it for
// the next run, and dead-letters it on its 3rd failure. Inngest can fan an
// event out to several functions itself, but a send to Inngest can't
// happen inside the statement that files the request, and a row written
// with the change leaves no gap between the two. The course's reference
// delivers every minute; every 5 keeps a deployment inside Inngest's free
// executions, and Deliver now is there for the impatient.
export const deliverEventsJob = inngest.createFunction(
  {
    id: "deliver-events",
    name: "Deliver the domain events",
    retries: 2,
    concurrency: { limit: 1 },
    triggers: [cron("*/5 * * * *"), eventsDeliverRequested],
  },
  async ({ step }) => {
    const results: Record<
      string,
      Awaited<ReturnType<typeof deliverEvents>>
    > = {};
    for (const consumer of CONSUMERS) {
      results[consumer.name] = await step.run(consumer.name, () =>
        deliverEvents(consumer),
      );
    }
    return results;
  },
);
