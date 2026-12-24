import Link from "next/link";
import type { ReactNode } from "react";
import { FiledAt } from "@/components/molecules/filed-at";
import { type Notification, recipientLabel } from "@/lib/inbox-model";

// The outbox: the messages a mail or chat integration would send, newest
// first, each with who it's for and a link to what it's about. The traces
// page shows ops's part of it as its alerts.
export function Outbox({
  notifications,
  actions,
  title = "Outbox",
  empty = "No messages yet. Notices to the reviewers, the teams and the uploaders show up here.",
}: {
  notifications: readonly Notification[];
  // A control beside the heading, such as Run the reminders now.
  actions?: ReactNode;
  title?: string;
  // What an empty list says.
  empty?: string;
}) {
  const id = title.toLowerCase().replace(/\W+/g, "-");
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 id={id} className="font-medium">
          {title}
        </h2>
        {actions}
      </div>
      {notifications.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border">
          {notifications.map((notification) => (
            <li key={notification.id} className="flex flex-col gap-1 p-3">
              <p className="text-sm text-muted-foreground">
                To {recipientLabel(notification.recipient)} ·{" "}
                <FiledAt createdAt={notification.createdAt} /> UTC
              </p>
              <p
                id={`outbox-${notification.id}`}
                className="text-sm break-words"
              >
                {notification.message}
                {notification.link && (
                  <>
                    {" "}
                    <Link
                      href={notification.link}
                      aria-describedby={`outbox-${notification.id}`}
                      className="underline underline-offset-4"
                    >
                      Open
                    </Link>
                  </>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
