import Link from "next/link";
import type { ReactNode } from "react";
import { FiledAt } from "@/components/molecules/filed-at";
import { type Notification, recipientLabel } from "@/lib/inbox-model";

// The outbox: the messages a mail or chat integration would send, newest
// first, each with who it's for and a link to what it's about.
export function Outbox({
  notifications,
  actions,
}: {
  notifications: readonly Notification[];
  // A control beside the heading, such as Run the reminders now.
  actions?: ReactNode;
}) {
  return (
    <section aria-labelledby="outbox" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 id="outbox" className="font-medium">
          Outbox
        </h2>
        {actions}
      </div>
      {notifications.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No messages yet. Notices to the reviewers, the teams and the uploaders
          show up here.
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border">
          {notifications.map((notification) => (
            <li key={notification.id} className="flex flex-col gap-1 p-3">
              <p className="text-sm text-muted-foreground">
                To {recipientLabel(notification.recipient)} ·{" "}
                <FiledAt createdAt={notification.createdAt} /> UTC
              </p>
              <p className="text-sm break-words">
                {notification.message}
                {notification.link && (
                  <>
                    {" "}
                    <Link
                      href={notification.link}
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
