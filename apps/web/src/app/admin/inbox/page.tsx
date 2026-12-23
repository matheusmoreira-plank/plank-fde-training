import type { Metadata } from "next";
import { Suspense } from "react";
import { AutoRefresh } from "@/components/molecules/auto-refresh";
import { FileUpload } from "@/components/molecules/file-upload";
import { InboxTable } from "@/components/organisms/inbox-table";
import { Outbox } from "@/components/organisms/outbox";
import { review, uploadDocuments } from "@/app/admin/inbox/actions";
import { config } from "@/lib/config";
import { listInbox } from "@/lib/inbox";
import { INBOX_BATCH, INBOX_RUNNING } from "@/lib/inbox-model";
import { listNotifications } from "@/lib/notify";

export const metadata: Metadata = { title: "Inbox" };

export default function InboxPage() {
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
          accept=".pdf,image/png,image/jpeg,image/webp"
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
      {/* Follows the runs under way, and the answered documents a run is
          filing. */}
      <AutoRefresh
        active={items.some(
          (item) =>
            INBOX_RUNNING.includes(item.status) ||
            (item.status === "awaiting_review" && item.decision !== null),
        )}
      />
      <InboxTable items={items} review={review} />
      <Outbox notifications={notifications} />
    </>
  );
}
