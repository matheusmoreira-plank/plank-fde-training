import { cron } from "inngest";
import { inngest } from "@/inngest/client";
import { watchRequested } from "@/inngest/events";
import { checkAlerts } from "@/lib/alerts";
import { config } from "@/lib/config";
import { OPS } from "@/lib/inbox-model";
import { notify } from "@/lib/notify";

// The watch over the traces, so WorkBot can run while nobody looks at it:
// every hour, and whenever someone asks from the traces page, a check step
// reads the last hour's failure rate and the last day's spend
// (src/lib/alerts.ts). Each alert is a step of its own that writes to the
// outbox for ops, keyed by its hour or day, so a retry, or a second run in
// the same hour, sends it once.

export const watch = inngest.createFunction(
  {
    id: "watch",
    name: "Watch the traces",
    retries: 3,
    triggers: [cron("0 * * * *"), watchRequested],
  },
  async ({ step }) => {
    const alerts = await step.run("check", () =>
      checkAlerts(config.alertDailyDollars),
    );
    for (const [index, alert] of alerts.entries()) {
      await step.run(`alert-${index + 1}`, async () => {
        await notify(OPS, alert.message, "/admin/traces", alert.key);
      });
    }
    return { alerts: alerts.map((alert) => alert.kind) };
  },
);
