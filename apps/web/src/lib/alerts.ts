import { query } from "@/lib/db";
import { formatDollars } from "@/lib/trace-model";

// What the hourly watch (src/inngest/watch.ts) alerts ops on, read from the
// traces: a failure rate over 10% in the last hour, across at least 10 calls,
// so 1 failure in 2 calls pages no one, and a day's spend over the budget.

export const MIN_CALLS = 10;
export const MAX_FAILURE_RATE = 0.1;

export type Alert = {
  kind: "failures" | "spend";
  message: string;
  // The outbox's key: one alert per hour for failures and per day for
  // spend, so a watch that runs again, on the hour or on demand, sends no
  // second one while the first still stands.
  key: string;
};

// The hours and the day a check falls in, in UTC, as the keys name them.
function stamps(now: Date) {
  const iso = now.toISOString();
  return { hour: iso.slice(0, 13), day: iso.slice(0, 10) };
}

export async function checkAlerts(
  budget: number,
  now: Date = new Date(),
): Promise<Alert[]> {
  const [[hour], [day]] = await Promise.all([
    query<{ calls: number; errors: number }>(
      `select count(*)::int as calls,
         (count(*) filter (where not ok))::int as errors
       from traces where time > $1::timestamptz - interval '1 hour'
         and time <= $1::timestamptz`,
      [now.toISOString()],
    ),
    query<{ dollars: number }>(
      `select coalesce(sum(dollars), 0)::float8 as dollars
       from traces where time > $1::timestamptz - interval '1 day'
         and time <= $1::timestamptz`,
      [now.toISOString()],
    ),
  ]);
  const at = stamps(now);
  const alerts: Alert[] = [];
  if (hour.calls >= MIN_CALLS && hour.errors / hour.calls > MAX_FAILURE_RATE) {
    alerts.push({
      kind: "failures",
      message: `${hour.errors} of the last hour's ${hour.calls} model calls failed (${Math.round((hour.errors / hour.calls) * 100)}%), over the 10% WorkBot alerts on.`,
      key: `watch:failures:${at.hour}`,
    });
  }
  if (day.dollars > budget) {
    alerts.push({
      kind: "spend",
      message: `Model calls cost ${formatDollars(day.dollars)} in the last 24 hours, over the ${formatDollars(budget)} budget (ALERT_DAILY_DOLLARS).`,
      key: `watch:spend:${at.day}`,
    });
  }
  return alerts;
}
