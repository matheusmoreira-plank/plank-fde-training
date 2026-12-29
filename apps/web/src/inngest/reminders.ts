import { cron } from "inngest";
import { inngest } from "@/inngest/client";
import { remindersRequested } from "@/inngest/events";
import { waitingSince } from "@/lib/inbox";
import { REVIEWERS, teamRecipient } from "@/lib/inbox-model";
import { notify } from "@/lib/notify";
import { TEAM_LABELS } from "@/lib/request-model";
import { openSince } from "@/lib/requests";

// The morning reminders, a scheduled agent: a cron trigger and steps. Every
// day at 09:00 UTC (Inngest reads a cron in UTC unless it names a time zone,
// as TZ=America/New_York 0 9 * * *), and whenever someone asks from the inbox,
// it nudges the reviewers on each document that has waited over a day, and
// checks in with the team on each request still open after a week. Each
// message is a step of its own, so a retry never sends one twice, and its
// key holds the run's id, for a step whose result the engine didn't record.
// Every late document and request gets its message, so a run takes a step
// for each: Inngest allows 1,000 steps a run, far past an inbox's day.

export const REMIND_AFTER_HOURS = 24;
export const CHECK_IN_AFTER_DAYS = 7;

// Dates in the messages, as the pages show them, in UTC.
const day = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeZone: "UTC",
});

export const reminders = inngest.createFunction(
  {
    id: "reminders",
    name: "Reminders",
    retries: 3,
    triggers: [cron("0 9 * * *"), remindersRequested],
  },
  async ({ step, runId }) => {
    // Each step returns ids, names and dates, small JSON, not rows.
    const waiting = await step.run("find-waiting", async () =>
      (await waitingSince(REMIND_AFTER_HOURS)).map(
        ({ id, name, waitingSince: since }) => ({ id, name, since }),
      ),
    );
    for (const document of waiting) {
      await step.run(`remind-${document.id}`, async () => {
        await notify(
          REVIEWERS,
          `${document.name} has waited for a review since ${day.format(new Date(document.since ?? Date.now()))}.`,
          "/admin/inbox",
          `remind:${document.id}:${runId}`,
        );
      });
    }

    const stale = await step.run("find-stale", async () =>
      (await openSince(CHECK_IN_AFTER_DAYS)).map(
        ({ id, title, team, createdAt }) => ({ id, title, team, createdAt }),
      ),
    );
    for (const request of stale) {
      await step.run(`check-in-${request.id}`, async () => {
        await notify(
          teamRecipient(request.team),
          `"${request.title}" has been open since ${day.format(new Date(request.createdAt))}. Is it still needed, ${TEAM_LABELS[request.team]}?`,
          `/requests/${request.id}`,
          `check-in:${request.id}:${runId}`,
        );
      });
    }

    return { reminded: waiting.length, checkedIn: stale.length };
  },
);
