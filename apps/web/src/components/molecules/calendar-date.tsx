// A calendar date such as 2026-11-03 has no time of day, so it formats in UTC
// to show the same day wherever the server runs.
const formatter = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeZone: "UTC",
});

export function CalendarDate({ date }: { date: string }) {
  const parsed = new Date(date);
  // A string that isn't a date has no machine-readable form, so it shows as is.
  if (Number.isNaN(parsed.getTime())) return <>{date}</>;
  return <time dateTime={date}>{formatter.format(parsed)}</time>;
}
