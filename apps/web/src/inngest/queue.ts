import { randomUUID } from "node:crypto";
import { inngest } from "@/inngest/client";
import { documentReceived } from "@/inngest/events";
import type { Reading } from "@/lib/documents";
import { isFileType, type Source } from "@/lib/extract";
import { discard, type ReceivedFile, receive } from "@/lib/inbox";
import type { HeldFlag, InboxItem } from "@/lib/inbox-model";
import type { RuleChange } from "@/lib/ticket-model";

// Keeps documents in the inbox and sends one document/received event for
// each, so the engine starts a run per document, in parallel, which reads
// it, asks a reviewer when one is needed, and files it. It returns before
// any model call. When the send fails, the documents no run has claimed
// are discarded, so none waits for a run that won't come: it gives the
// ones kept, and why keeping them or the send failed.
export async function queueDocuments(
  files: readonly ReceivedFile[],
  uploader: string | undefined,
  // The signed-in user, when the uploader is a visitor, as on the inbox.
  uploadedBy?: string,
): Promise<{
  received: InboxItem[];
  kept: InboxItem[];
  failure?: string;
  // Whether which were kept can't be told, so the inbox is to be checked
  // before they are sent again.
  unsure?: true;
}> {
  // Each document's id comes first, so an insert whose answer was lost can
  // still have its runs.
  const ids = files.map(() => randomUUID());
  // Each event's id is the document's, so a send that is retried starts no
  // second run.
  const start = () =>
    inngest.send(
      ids.map((id) =>
        documentReceived.create(
          { id, sender: uploader ?? "anonymous" },
          { id: `received-${id}` },
        ),
      ),
    );
  let received: InboxItem[];
  try {
    received = await receive(files, uploader, ids, uploadedBy);
  } catch (cause) {
    // A batch is kept whole or not at all, but an insert whose answer was
    // lost may have been kept: which can't be told. Its runs are started
    // anyway, so a kept document is read, and one not kept ends its run at
    // once, as a discarded one does. When they can't be, the documents no
    // run has claimed are discarded, so none waits for a run that won't
    // come.
    await start().catch(() => discard(ids).catch(() => undefined));
    return {
      received: [],
      kept: [],
      failure: cause instanceof Error ? cause.message : String(cause),
      unsure: true,
    };
  }
  try {
    await start();
    return { received, kept: received };
  } catch (cause) {
    // The engine may have taken some events anyway, as when its answer was
    // lost on the way, and a run that has claimed its document keeps it.
    const failure = cause instanceof Error ? cause.message : String(cause);
    let removed: Set<string>;
    try {
      removed = new Set(await discard(received.map((item) => item.id)));
    } catch (cleanup) {
      // Neither sent nor cleared: which are kept, as a run may have
      // claimed one, can't be told.
      return {
        received,
        kept: [],
        failure: `${failure}, and the cleanup failed too: ${cleanup instanceof Error ? cleanup.message : String(cleanup)}`,
        unsure: true,
      };
    }
    return {
      received,
      kept: received.filter((item) => !removed.has(item.id)),
      failure,
    };
  }
}

// A document a path that files at once may not file, as an invoice the
// rules flag for a person: a file is kept in the inbox with its flags and
// its reading, which the run takes and files once a reviewer approves it.
// Text or a page, which the inbox can't hold, isn't kept.
export async function holdForReview(
  source: Source,
  name: string,
  uploader: string | undefined,
  held: {
    flags: readonly HeldFlag[];
    reading: Reading;
    changes?: readonly RuleChange[];
  },
): Promise<
  { item: InboxItem } | { notAFile: true } | { failure: string; unsure?: true }
> {
  if (source.kind !== "file" || !isFileType(source.mediaType)) {
    return { notAFile: true };
  }
  // Its flags and the reading that raised them go with it: the run takes
  // the reading as its own, so the reviewer checks what was flagged.
  const { kept, failure, unsure } = await queueDocuments(
    [
      {
        name,
        mediaType: source.mediaType,
        bytes: source.data,
        held: held.flags,
        applied: held.changes ?? [],
        read: held.reading,
      },
    ],
    uploader,
  );
  const [item] = kept;
  if (item) return { item };
  return unsure
    ? { failure: failure ?? "", unsure }
    : { failure: failure ?? "nothing was kept" };
}
