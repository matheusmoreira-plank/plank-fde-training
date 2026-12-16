// Filed times render on the server, so they're shown in UTC and say so
// wherever this appears.
const filedAt = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export function FiledAt({ createdAt }: { createdAt: string }) {
  return (
    <time dateTime={createdAt}>{filedAt.format(new Date(createdAt))}</time>
  );
}
