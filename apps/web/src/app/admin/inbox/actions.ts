"use server";

import { requireUser } from "@/lib/auth";

import { refresh } from "next/cache";
import { z } from "zod";
import type { ActionButtonState } from "@/components/molecules/action-button";
import type { FileUploadState } from "@/components/molecules/file-upload";
import type { ReviewFormState } from "@/components/molecules/review-form";
import { inngest } from "@/inngest/client";
import { documentReviewed, remindersRequested } from "@/inngest/events";
import { queueDocuments } from "@/inngest/queue";
import { config } from "@/lib/config";
import { correctionName, readCorrections } from "@/lib/corrections";
import { documentName } from "@/lib/documents";
import { documentTypeOf, type FileType } from "@/lib/files";
import { getItem, markReviewSent, recordDecision } from "@/lib/inbox";
import { INBOX_BATCH, REVIEW_DECISIONS } from "@/lib/inbox-model";
import { visitorId } from "@/lib/visitor";

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

// Keeps a batch of documents in the inbox, a run for each in parallel
// (queueDocuments), and returns before any model call: the runs do the
// reading.
export async function uploadDocuments(
  _state: FileUploadState,
  formData: FormData,
): Promise<FileUploadState> {
  const user = await requireUser("agent");
  const files = formData
    .getAll("documents")
    .filter((value): value is File => value instanceof File)
    .filter((file) => file.size > 0);
  if (files.length === 0) {
    return { error: "Choose the PDFs, images or Word files to upload." };
  }
  if (files.length > INBOX_BATCH) {
    return {
      error: `Upload up to ${INBOX_BATCH} documents at once; these are ${files.length}.`,
    };
  }
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > config.uploadLimitBytes) {
    return {
      error: `These are over ${config.uploadLimitBytes / 1_000_000} MB together, the most WorkBot takes at once here.`,
    };
  }
  // Each file's type is read from its bytes, never its name or the type
  // the browser declares.
  const read: { name: string; mediaType: FileType; bytes: Uint8Array }[] = [];
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const name = documentName(file.name);
    const typed = documentTypeOf(bytes, name);
    if ("error" in typed) return { error: typed.error };
    read.push({ name, mediaType: typed.type, bytes });
  }

  const {
    received: items,
    kept,
    failure,
    unsure,
  } = await queueDocuments(read, await visitorId(), user.id);
  if (failure !== undefined) {
    if (unsure) {
      refresh();
      return {
        error: `WorkBot couldn't tell whether it kept ${items.length === 1 ? "it" : "them"} (${failure}): check the inbox below before uploading again.`,
      };
    }
    if (kept.length === 0) {
      return {
        error: `WorkBot couldn't start reading ${items.length === 1 ? "it" : "them"}, so nothing was kept: ${failure}`,
      };
    }
    refresh();
    return {
      error: `WorkBot couldn't confirm it started reading them (${failure}). It is reading ${kept.map((item) => item.name).join(", ")}, shown below, so upload only the others again.`,
    };
  }
  refresh();
  return {};
}

const reviewInput = z.object({
  id: z.uuid(),
  decision: z.enum(REVIEW_DECISIONS),
  round: z.coerce.number().int().positive(),
});

// A reviewer's answer to a document that waits: approve it, with the
// corrected fields, or reject it. The id and the decision are checked with
// Zod, since an event is an input like any other, and the corrections against
// the document's schema. The answer is recorded on the row before the event
// goes, so a run that missed the event still finds it, and the row records
// whether the event went out.
export async function review(
  _state: ReviewFormState,
  formData: FormData,
): Promise<ReviewFormState> {
  await requireUser("agent");
  const parsed = reviewInput.safeParse({
    id: formData.get("id"),
    decision: formData.get("decision"),
    round: formData.get("round") ?? 1,
  });
  if (!parsed.success) {
    return { error: "That review didn't name a document and a decision." };
  }
  const { id, decision, round } = parsed.data;
  const item = await getItem(id);
  if (item?.status !== "awaiting_review" || !item.type || !item.data) {
    return { error: "This document isn't waiting for a review any more." };
  }
  // A form of an earlier round showed less than this one asks.
  if (item.reviewRound !== round) {
    return {
      error:
        "This document was opened again for another review: reload the page to see what it asks now.",
    };
  }

  let corrections: Record<string, unknown> = {};
  if (decision === "approve") {
    const read = readCorrections(item.type, item.data, item.review, (name) => {
      const value = formData.get(name);
      return typeof value === "string" ? value : null;
    });
    if (!read.ok) {
      // What was typed goes back, so the reviewer fixes one field rather
      // than typing every correction again.
      const values = Object.fromEntries(
        item.review.flatMap((field) => {
          const value = formData.get(correctionName(field));
          return typeof value === "string"
            ? [[correctionName(field), value]]
            : [];
        }),
      );
      return { error: read.error, values };
    }
    corrections = read.corrections;
  }
  if (!(await recordDecision(id, { decision, corrections }, round))) {
    return { error: "This document has its answer already." };
  }
  try {
    // Each round's answer is an event of its own, which the engine keeps.
    await inngest.send(
      documentReviewed.create(
        { id, decision, corrections, round },
        { id: `reviewed-${id}-${round}` },
      ),
    );
  } catch (cause) {
    // The answer is on the row, and the run reads it there when its wait
    // ends, so the review stands. The row says it hasn't gone out, so the
    // inbox says when it will be acted on, after the refresh too.
    console.error("The review's event wasn't sent.", cause);
    refresh();
    return {};
  }
  await markReviewSent(id, round);
  refresh();
  return {};
}

// Runs the morning reminders now, by sending the event they also start on.
// The run writes its messages to the outbox a moment later.
export async function runReminders(): Promise<ActionButtonState> {
  await requireUser("agent");
  try {
    await inngest.send(remindersRequested.create({}));
  } catch (cause) {
    return { error: `WorkBot couldn't start the reminders: ${message(cause)}` };
  }
  return {
    done: "The reminders are running; their messages show up in the outbox.",
    at: Date.now(),
  };
}
