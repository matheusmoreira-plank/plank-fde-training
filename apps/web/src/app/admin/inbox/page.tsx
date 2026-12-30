import { Guarded } from "@/lib/guard";
import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionButton } from "@/components/molecules/action-button";
import { AutoRefresh } from "@/components/molecules/auto-refresh";
import { FileUpload } from "@/components/molecules/file-upload";
import { InboxTable } from "@/components/organisms/inbox-table";
import { Outbox } from "@/components/organisms/outbox";
import {
  review,
  runReminders,
  uploadDocuments,
} from "@/app/admin/inbox/actions";
import { config } from "@/lib/config";
import { listInbox } from "@/lib/inbox";
import { INBOX_BATCH, isUnderWay } from "@/lib/inbox-model";
import { listNotifications } from "@/lib/notify";

export const metadata: Metadata = { title: "Inbox" };

function InboxPage() {
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Inbox</h1>
          <p className="text-sm text-muted-foreground">
            Upload up to {INBOX_BATCH} documents at once. WorkBot reads each in
            its own run, files the ones it is sure of, and asks a reviewer about
            the rest.
          </p>
        </div>
        <FileUpload
          action={uploadDocuments}
          name="documents"
          accept=".pdf,.docx,image/png,image/jpeg,image/webp"
          label="Upload documents"
          busy="Uploading…"
          limitBytes={config.uploadLimitBytes}
          multiple
          maxFiles={INBOX_BATCH}
        />
      </div>
      {/* The runs change the rows between requests, so they render at
          request time and the static shell holds the fallback. */}
      <Suspense
        fallback={<p className="text-muted-foreground">Loading the inbox…</p>}
      >
        <Inbox />
      </Suspense>
    </>
  );
}

async function Inbox() {
  const [items, notifications] = await Promise.all([
    listInbox(),
    listNotifications(20),
  ]);
  return (
    <>
      <AutoRefresh active={items.some((item) => isUnderWay(item))} />
      <InboxTable items={items} review={review} />
      <Outbox
        notifications={notifications}
        actions={
          <ActionButton
            action={runReminders}
            label="Run the reminders now"
            busy="Starting…"
          />
        }
      />
    </>
  );
}

// Only for a viewer or above, signed in (src/lib/guard.tsx).
export default function GuardedInboxPage() {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted-foreground">
          Checking who is signed in…
        </p>
      }
    >
      <Guarded role="viewer" path="/admin/inbox">
        <InboxPage />
      </Guarded>
    </Suspense>
  );
}
