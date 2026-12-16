// A calendar date such as 2026-11-03 has no time of day, so it formats in UTC
// to show the same day wherever the server runs.
const formatter = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeZone: "UTC",
});

export function CalendarDate({ date }: { date: string }) {
  return <time dateTime={date}>{formatter.format(new Date(date))}</time>;
}
