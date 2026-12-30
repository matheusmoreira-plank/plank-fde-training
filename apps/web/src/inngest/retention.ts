import { cron } from "inngest";
import { inngest } from "@/inngest/client";
import { applyRetention } from "@/lib/retention";

// Every night at 02:30 UTC, deletes what has outlived its retention window
// (src/lib/retention.ts), in one step whose counts say what it removed.
export const retention = inngest.createFunction(
  {
    id: "retention",
    name: "Delete old data",
    retries: 3,
    triggers: [cron("30 2 * * *")],
  },
  async ({ step }) => step.run("delete", () => applyRetention()),
);
