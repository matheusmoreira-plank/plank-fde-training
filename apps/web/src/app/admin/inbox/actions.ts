"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import type { ActionButtonState } from "@/components/molecules/action-button";
import type { FileUploadState } from "@/components/molecules/file-upload";
import type { ReviewFormState } from "@/components/molecules/review-form";
import { inngest } from "@/inngest/client";
import {
  documentReceived,
  documentReviewed,
  remindersRequested,
} from "@/inngest/events";
import { config } from "@/lib/config";
import { correctionName, readCorrections } from "@/lib/corrections";
import { documentName } from "@/lib/documents";
import { type FileType, isFileType } from "@/lib/extract";
import {
  discard,
  getItem,
  markReviewSent,
  receive,
  recordDecision,
} from "@/lib/inbox";
import { INBOX_BATCH, REVIEW_DECISIONS } from "@/lib/inbox-model";
import { visitorId } from "@/lib/visitor";

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

// Keeps a batch of documents in the inbox and sends one document/received
// event for each, so the engine starts a run per document, in parallel. It
// returns before any model call: the runs do the reading. When the send
// fails, the documents are discarded, so none waits for a run that won't
// come.
export async function uploadDocuments(
  _state: FileUploadState,
  formData: FormData,
): Promise<FileUploadState> {
  const files = formData
    .getAll("documents")
    .filter((value): value is File => value instanceof File)
    .filter((file) => file.size > 0);
  if (files.length === 0) {
    return { error: "Choose the PDFs or images to upload." };
  }
  if (files.length > INBOX_BATCH) {
    return {
      error: `Upload up to ${INBOX_BATCH} documents at once; these are ${files.length}.`,
    };
  }
  const wrong = files.find((file) => !isFileType(file.type));
  if (wrong) {
    return {
      error: `${wrong.name} isn't a PDF or a PNG, JPEG or WebP image.`,
    };
  }
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > config.uploadLimitBytes) {
    return {
      error: `These are over ${config.uploadLimitBytes / 1_000_000} MB together, the most WorkBot takes at once here.`,
    };
  }

  const items = await receive(
    await Promise.all(
      files.map(async (file) => ({
        name: documentName(file.name),
        mediaType: file.type as FileType,
        bytes: new Uint8Array(await file.arrayBuffer()),
      })),
    ),
    await visitorId(),
  );
  try {
    // Each event's id is the document's, so a send that is retried starts
    // no second run.
    await inngest.send(
      items.map((item) =>
        documentReceived.create({ id: item.id }, { id: `received-${item.id}` }),
      ),
    );
  } catch (cause) {
    // The engine may have taken some events anyway, as when its answer was
    // lost on the way, and a run that has claimed its document keeps it.
    const removed = new Set(await discard(items.map((item) => item.id)));
    const kept = items.filter((item) => !removed.has(item.id));
    if (kept.length === 0) {
      return {
        error: `WorkBot couldn't start reading ${items.length === 1 ? "it" : "them"}, so nothing was kept: ${message(cause)}`,
      };
    }
    refresh();
    return {
      error: `WorkBot couldn't confirm it started reading them (${message(cause)}). It is reading ${kept.map((item) => item.name).join(", ")}, shown below, so upload only the others again.`,
    };
  }
  refresh();
  return {};
}

const reviewInput = z.object({
  id: z.uuid(),
  decision: z.enum(REVIEW_DECISIONS),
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
  const parsed = reviewInput.safeParse({
    id: formData.get("id"),
    decision: formData.get("decision"),
  });
  if (!parsed.success) {
    return { error: "That review didn't name a document and a decision." };
  }
  const { id, decision } = parsed.data;
  const item = await getItem(id);
  if (item?.status !== "awaiting_review" || !item.type || !item.data) {
    return { error: "This document isn't waiting for a review any more." };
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
  if (!(await recordDecision(id, { decision, corrections }))) {
    return { error: "This document has its answer already." };
  }
  try {
    await inngest.send(
      documentReviewed.create(
        { id, decision, corrections },
        { id: `reviewed-${id}` },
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
  await markReviewSent(id);
  refresh();
  return {};
}

// Runs the morning reminders now, by sending the event they also start on.
// The run writes its messages to the outbox a moment later.
export async function runReminders(): Promise<ActionButtonState> {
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
