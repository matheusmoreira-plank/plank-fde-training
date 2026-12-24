// Filed times render on the server, so they're shown in UTC and say so
// wherever this appears.
const filedAt = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export function FiledAt({ createdAt }: { createdAt: string }) {
  const date = new Date(createdAt);
  return (
    <time dateTime={createdAt}>
      {Number.isNaN(date.getTime()) ? createdAt : filedAt.format(date)}
    </time>
  );
}
