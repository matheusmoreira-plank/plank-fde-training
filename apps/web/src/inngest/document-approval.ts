import { NonRetriableError } from "inngest";
import { z } from "zod";
import { inngest } from "@/inngest/client";
import { documentReceived, documentReviewed } from "@/inngest/events";
import { ModelSetupError, modelFor } from "@/lib/routing";
import {
  DOCUMENT_KIND_LABELS,
  type DocumentKind,
  type DocumentRecord,
  fieldLabel,
  type Path,
  schemas,
  withAddedFields,
} from "@/lib/document-model";
import { classify, documentRequest, reviewOf } from "@/lib/documents";
import type { Flag } from "@/lib/rules";
import type { RuleChange } from "@/lib/ticket-model";
import { failFast } from "@/inngest/fail-fast";
import { recordDeadLetter } from "@/lib/dead-letters";
import { NotAWordDocument } from "@/lib/docx";
import { PAGE_ADDRESS, PASTED_TEXT } from "@/lib/files";
import { DocumentTooLong, extract, route, type Source } from "@/lib/extract";
import {
  attachRecord,
  claimRun,
  type Decision,
  expireUnanswered,
  failItem,
  fileOf,
  fileRequest,
  getItem,
  reopenReview,
  updateItem,
} from "@/lib/inbox";
import { REVIEW_DAYS, REVIEWERS, uploaderRecipient } from "@/lib/inbox-model";
import { notify } from "@/lib/notify";
import { TEAM_LABELS } from "@/lib/request-model";
import { TENANTS } from "@/lib/trace-model";
import { withTrace } from "@/lib/tracing";

// The document approval workflow: Day 17's pipeline as durable steps. It
// classifies a document and extracts its record. When a field is doubtful,
// it asks the reviewers and pauses until one answers, for up to 3 days,
// without holding a server. Then it files the request, keeps the record on
// it and tells the uploader.
//
// The engine runs the function from the top after every step and every
// pause, and a step it has recorded returns its saved result instead of
// running again. So the model calls and each write are steps, and a step's
// result is small JSON: the record and its scores, or the request's id, title
// and team. Each step reads the file from the database rather than from the
// step before, and writes its outcome to the inbox row, which is what the
// inbox page shows.

export const REVIEW_TIMEOUT = `${REVIEW_DAYS}d` as const;

// The document as it goes to the model, as its text or as the file (route
// in src/lib/extract.ts), with that path.
async function routed(id: string): Promise<{ path: Path; source: Source }> {
  const file = await fileOf(id);
  // A retry can't bring back a document that isn't there.
  if (!file) throw new NonRetriableError(`Document ${id} is not in the inbox.`);
  try {
    // Pasted text and a page's address came through the documents API.
    if (file.mediaType === PASTED_TEXT || file.mediaType === PAGE_ADDRESS) {
      const value = new TextDecoder().decode(file.bytes);
      return {
        path: "text",
        source:
          file.mediaType === PASTED_TEXT
            ? { kind: "text", text: value }
            : { kind: "url", url: value },
      };
    }
    return await route({
      kind: "file",
      data: file.bytes,
      mediaType: file.mediaType,
    });
  } catch (cause) {
    // A Word file that doesn't read, or is too long to read whole, reads
    // no better on a retry.
    if (cause instanceof NotAWordDocument || cause instanceof DocumentTooLong) {
      throw new NonRetriableError(cause.message);
    }
    throw cause;
  }
}

async function source(id: string): Promise<Source> {
  return (await routed(id)).source;
}

// A model step's trace: charged to the workflow, named by its step.
function traceOf(name: string) {
  return { tenant: TENANTS.workflow, name: `document-approval/${name}` };
}

// The extract task's model, as Day 17's upload uses. A missing key fails the
// run at once rather than after 3 retries.
function model() {
  try {
    return modelFor("extract");
  } catch (error) {
    if (error instanceof ModelSetupError) {
      throw new NonRetriableError(error.message, { cause: error });
    }
    throw error;
  }
}

// The record with a reviewer's corrections, checked against its kind's
// schema. A correction to a field the schema doesn't have is dropped.
function corrected(
  type: DocumentKind,
  record: Record<string, unknown>,
  corrections: Record<string, unknown>,
): Record<string, unknown> {
  const schema = schemas[type];
  const fields = Object.fromEntries(
    Object.entries(corrections).filter(([field]) => field in schema.shape),
  );
  const parsed = schema.safeParse({
    ...withAddedFields(type, record),
    ...fields,
  });
  if (!parsed.success) {
    throw new NonRetriableError(
      `The corrections don't fit the ${DOCUMENT_KIND_LABELS[type].toLowerCase()} schema: ${z.prettifyError(parsed.error)}`,
    );
  }
  return parsed.data;
}

function list(fields: readonly string[]): string {
  return fields.length > 1
    ? `${fields.slice(0, -1).join(", ")} and ${fields.at(-1)}`
    : fields.join("");
}

// Marks a failed run's document and tells the uploader, so a document never
// sits at Received for good. A document already filed stays filed.
export async function markFailed(id: string, error: Error): Promise<void> {
  const item = await failItem(id, error.message);
  if (item?.status === "failed") {
    await notify(
      uploaderRecipient(item.uploader),
      `WorkBot couldn't file ${item.name}: ${error.message}`,
      "/admin/inbox",
      `${id}:failed`,
    );
  }
}

// Whether 2 flags are one: the rule, its field, its team and its reason,
// so a flag whose team or reason changed while a run waited is a new one
// to show.
function sameFlag(a: Flag, b: Flag): boolean {
  return (
    a.rule === b.rule &&
    a.field === b.field &&
    a.for === b.for &&
    a.reason === b.reason
  );
}

// The dead letter a failed run leaves: the event it ran on, whose
// data.id is the inbox row's id, which /admin/jobs reads back to name the
// document, and its sender as the owner.
export function letterFor(
  received: { name: string; data?: { id?: string; sender?: string | null } },
  error: Error,
) {
  return {
    source: "document-approval",
    owner: received.data?.sender ?? null,
    event: { name: received.name, data: received.data ?? {} },
    error: error.message,
  };
}

export const documentApproval = inngest.createFunction(
  {
    id: "document-approval",
    name: "Document approval",
    // An error no retry fixes ends the run at once (failFast); anything
    // else is retried 3 times, with the engine's backoff.
    retries: 3,
    triggers: [documentReceived],
    // One run per document: the engine skips a second event of the same id,
    // as from a send that was retried, for 24 hours, and a run claims its
    // document (claimRun). A dead letter sent back is a new event id.
    // The workers are shared fairly: 2 documents at a time per sender, and
    // 10 in all, so one sender's backlog never takes every slot.
    concurrency: [{ key: "event.data.sender", limit: 2 }, { limit: 10 }],
    // When a step has spent its retries, the run fails, and the engine runs
    // this as a function of its own: the document is marked failed, and
    // the run is kept in the dead letters.
    onFailure: async ({ event, error }) => {
      const received = event.data.event;
      await markFailed(received.data.id, error);
      await recordDeadLetter(letterFor(received, error));
    },
  },
  async ({ event, step, runId }) => {
    const { id } = event.data;
    // Reading a row is no step: its name and uploader never change.
    const item = await getItem(id);
    // The upload discards its documents when it can't tell the engine, and
    // the engine may have taken the event anyway, as when its answer was
    // lost on the way. That run ends here: the uploader was told nothing
    // was kept. (The upload only discards documents no run has claimed.)
    if (!item) return { status: "discarded" as const };
    const uploader = uploaderRecipient(item.uploader);

    // An event sent again, past the engine's deduplication, starts a second
    // run on a document that has its own.
    const claimed = await step.run("claim", () => claimRun(id, runId));
    if (!claimed) return { status: "duplicate" as const };

    // A document a path that files at once held for a reviewer comes with
    // its reading (holdForReview), which the run takes as its own, so the
    // reviewer checks what was flagged, and no model reads it twice.
    const type = await step.run("classify", async () => {
      const kept = await getItem(id);
      if (kept?.type) return kept.type;
      const file = await source(id);
      const kind = await withTrace(traceOf("classify"), () =>
        failFast(() => classify(file, model())),
      );
      await updateItem(id, { type: kind });
      return kind;
    });

    // The path the reading took is part of the step's result, so a review
    // that waits for days files the path the model read it by.
    const extraction = await step.run("extract", async () => {
      const kept = await getItem(id);
      const { path, source: file } = await routed(id);
      if (kept?.data && kept.confidence) {
        await updateItem(id, { status: "extracted" });
        return {
          data: kept.data,
          confidence: kept.confidence,
          review: kept.review,
          path,
        };
      }
      const { data, confidence, review } = await withTrace(
        traceOf("extract"),
        () => failFast(() => extract(file, schemas[type], model())),
      );
      await updateItem(id, { status: "extracted", data, confidence, review });
      return {
        data: data as Record<string, unknown>,
        confidence,
        review,
        path,
      };
    });

    let record = extraction.data;
    // The fields the reader doubted and those the invoice rules flag for a
    // person, as an invoice over $5,000, beside the flags a path that files
    // at once kept on the row when it held the document (holdForReview), so
    // a second reading never files what a first one held. A step, so a rule
    // changed while the run waits changes nothing it has asked; the flags
    // and the fields go on the row.
    const ruled = await step.run("rules", async () => {
      const kept = await getItem(id);
      // A document filed before the rules came, by a run that replays
      // now, stays as filed: its review replays as it was, the reader's
      // fields with their corrections, and no flag reopens it.
      if (kept?.requestId) {
        return {
          review: extraction.review,
          flags: [] as Flag[],
          changes: [] as RuleChange[],
          filed: true,
        };
      }
      const own = reviewOf(type, extraction.data, extraction.review);
      const held = kept?.held ?? [];
      const flags = [
        ...held,
        ...own.flags.filter(
          (flag) => !held.some((kept) => sameFlag(kept, flag)),
        ),
      ];
      const fields = [
        ...new Set([
          ...own.review,
          ...flags
            .map((flag) => flag.field)
            .filter((field) => field in extraction.data),
        ]),
      ];
      // The audit a path that held it began, and this reading's changes,
      // each once.
      const begun = kept?.applied ?? [];
      const changes = [
        ...begun,
        ...own.changes.filter(
          (change) =>
            !begun.some(
              (entry) => JSON.stringify(entry) === JSON.stringify(change),
            ),
        ),
      ];
      await updateItem(id, { review: fields, held: flags, applied: changes });
      return { review: fields, flags, changes, filed: false };
    });
    let review = ruled.review;
    // The flags a reviewer has been shown, and those to show: a correction
    // may raise one more, as a total corrected past $5,000, which asks again
    // before the document is filed. Each flag is shown once, so the rounds
    // end; the first keeps its steps' names, as runs waiting replay them.
    // What was shown is what each asking step says it showed: one recorded
    // before rounds, as a run waiting when they came, says nothing, so its
    // flags have a round of their own.
    let shown: Flag[] = [];
    // The rules' changes, each round's, from the steps that made them: each
    // step writes the whole audit, so one run again writes the same.
    let audit: RuleChange[] = ruled.changes;
    let flags = ruled.flags;
    for (let round = 1; review.length > 0 || flags.length > 0; round += 1) {
      const suffix = round === 1 ? "" : `-${round}`;
      const asking = { review, flags, held: [...shown, ...flags] };
      const told = await step.run(
        round === 1 ? "ask-for-review" : `reopen${suffix}`,
        async () => {
          if (round === 1) {
            await updateItem(id, { status: "awaiting_review" });
          } else {
            await reopenReview(id, {
              from: round - 1,
              data: record,
              review: asking.review,
              held: asking.held,
            });
          }
          const reasons = asking.flags
            .map(
              (flag) =>
                ` ${fieldLabel(flag.field)} is flagged for ${TEAM_LABELS[flag.for] ?? flag.for}: ${flag.reason}.`,
            )
            .join("");
          const fields =
            asking.review.length > 0
              ? ` of ${asking.review.length} ${asking.review.length === 1 ? "field" : "fields"}: ${list(asking.review.map(fieldLabel))}`
              : "";
          await notify(
            REVIEWERS,
            `${item.name} needs a review${fields}.${reasons}`,
            "/admin/inbox",
            `${id}:review${suffix}`,
          );
          return asking.flags;
        },
      );
      shown = [...shown, ...((told as Flag[] | undefined) ?? [])];

      // The first round takes an answer by its document, as one sent
      // before rounds names none; a later one only its own round's.
      const answer = await step.waitForEvent(`review${suffix}`, {
        event: documentReviewed,
        timeout: REVIEW_TIMEOUT,
        ...(round === 1
          ? { match: "data.id" }
          : {
              if: `async.data.id == "${id}" && async.data.round == ${round}`,
            }),
      });
      // The engine drops an event that comes before the run has begun to
      // wait, as after a crash between asking and waiting. The review
      // records each answer on the row before it sends the event, so a run
      // that times out expires the document only if the row has no answer,
      // and goes on with the answer if it has. (The step's result comes back
      // as JSON, which loses its type.)
      const decision: Decision | null =
        answer?.data ??
        ((await step.run(`expire${suffix}`, async () => {
          const recorded = await expireUnanswered(id);
          if (!recorded) {
            await notify(
              uploader,
              `No one reviewed ${item.name} within ${REVIEW_DAYS} days, so WorkBot didn't file it.`,
              "/admin/inbox",
              `${id}:expired`,
            );
          }
          return recorded;
        })) as Decision | null);
      if (!decision) return { status: "expired" as const };
      if (decision.decision === "reject") {
        await step.run(`reject${suffix}`, async () => {
          await updateItem(id, { status: "rejected" });
          await notify(
            uploader,
            `A reviewer rejected ${item.name}, so WorkBot didn't file it.`,
            "/admin/inbox",
            `${id}:rejected`,
          );
        });
        return { status: "rejected" as const };
      }
      // A person has checked the fields asked, so none is left to check,
      // but a flag the correction raised, which no one was shown.
      record = corrected(type, record, decision.corrections);
      const corrections = record;
      const before = audit;
      const later = await step.run(`rules-${round + 1}`, async () => {
        if (ruled.filed) return { flags: [] as Flag[], changes: [] };
        const found = reviewOf(type, corrections, []);
        const fresh = found.flags.filter(
          (flag) => !shown.some((kept) => sameFlag(kept, flag)),
        );
        // The changes of a rule that raised a flag no one was shown join
        // the record's audit, after the rounds' before; one already shown
        // opens no round, and changes nothing the audit keeps.
        const changes = found.changes.filter((change) =>
          fresh.some((flag) => flag.rule === change.rule),
        );
        if (changes.length > 0) {
          await updateItem(id, { applied: [...before, ...changes] });
        }
        return { flags: fresh, changes };
      });
      audit = [...audit, ...(later.changes as RuleChange[])];
      const raised = later.flags as Flag[];
      flags = raised;
      review = [
        ...new Set(
          raised.map((flag) => flag.field).filter((field) => field in record),
        ),
      ];
    }

    const request = await step.run("file", async () => {
      const filed = await fileRequest(
        id,
        documentRequest({ type, data: record } as DocumentRecord, item.name),
      );
      if (!filed.ok) {
        throw new NonRetriableError(
          `The request didn't pass: ${Object.keys(filed.errors).join(", ")}.`,
        );
      }
      const { id: requestId, title, team } = filed.request;
      return { id: requestId, title, team };
    });

    await step.run("attach", async () => {
      await attachRecord(id, {
        type,
        path: extraction.path,
        data: record,
        confidence: extraction.confidence,
        review,
      });
    });

    await step.run("notify", async () => {
      await notify(
        uploader,
        `WorkBot filed ${item.name} as "${request.title}" for ${TEAM_LABELS[request.team]}.`,
        `/requests/${request.id}`,
        `${id}:filed`,
      );
    });

    return { status: "stored" as const, requestId: request.id };
  },
);
