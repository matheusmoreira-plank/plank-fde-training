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
): Promise<{ received: InboxItem[]; kept: InboxItem[]; failure?: string }> {
  let received: InboxItem[];
  try {
    received = await receive(files, uploader);
  } catch (cause) {
    // A batch is kept whole or not at all: nothing was kept.
    return {
      received: [],
      kept: [],
      failure: cause instanceof Error ? cause.message : String(cause),
    };
  }
  try {
    // Each event's id is the document's, so a send that is retried starts
    // no second run.
    await inngest.send(
      received.map((item) =>
        documentReceived.create({ id: item.id }, { id: `received-${item.id}` }),
      ),
    );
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
      // claimed one, can't be told, so none is said to be.
      return {
        received,
        kept: [],
        failure: `${failure}, and WorkBot couldn't tell which it kept: ${cleanup instanceof Error ? cleanup.message : String(cleanup)}`,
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
): Promise<{ item: InboxItem } | { notAFile: true } | { failure: string }> {
  if (source.kind !== "file" || !isFileType(source.mediaType)) {
    return { notAFile: true };
  }
  // Its flags and the reading that raised them go with it: the run takes
  // the reading as its own, so the reviewer checks what was flagged.
  const { kept, failure } = await queueDocuments(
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
  return item ? { item } : { failure: failure ?? "nothing was kept" };
}
