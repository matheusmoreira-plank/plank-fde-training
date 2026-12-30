import { beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import { listDocuments } from "@/lib/document-store";
import {
  attachRecord,
  claimRun,
  discard,
  expireUnanswered,
  failItem,
  fileOf,
  fileRequest,
  getItem,
  listInbox,
  markReviewSent,
  receive,
  recordDecision,
  reopenReview,
  updateItem,
  waitingSince,
} from "@/lib/inbox";
import { listNotifications, MAX_MESSAGE, notify } from "@/lib/notify";
import { listRequests } from "@/lib/requests";

const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const uploader = "0b7c3f7e-5a3b-4f6e-9a51-5d8c2f3b4a10";

const fields = {
  title: "Pay Acme Supplies Co. invoice INV-4471, USD 1,551.35",
  details: "Invoice INV-4471 from Acme Supplies Co.",
  team: "finance",
  priority: "normal",
} as const;

beforeEach(async () => {
  await query("delete from inbox");
  await query("delete from notifications");
  await query("delete from requests");
});

describe("the inbox", () => {
  test("keeps a batch as received, with each file's bytes", async () => {
    const items = await receive(
      [
        { name: "invoice-1.pdf", mediaType: "application/pdf", bytes: pdf },
        { name: "form.png", mediaType: "image/png", bytes: pdf.slice(0, 4) },
      ],
      uploader,
    );

    expect(items.map(({ name, status }) => ({ name, status }))).toEqual([
      { name: "invoice-1.pdf", status: "received" },
      { name: "form.png", status: "received" },
    ]);
    expect(items[0]).toMatchObject({
      uploader,
      type: null,
      data: null,
      review: [],
      requestId: null,
      waitingSince: null,
    });
    const file = await fileOf(items[0].id);
    expect(file?.mediaType).toBe("application/pdf");
    expect([...(file?.bytes ?? [])]).toEqual([...pdf]);
    expect((await listInbox()).map((item) => item.name)).toEqual([
      "form.png",
      "invoice-1.pdf",
    ]);
    expect(await getItem("not-an-id")).toBeUndefined();
    expect(await fileOf("not-an-id")).toBeUndefined();
  });

  test("discards documents the engine never heard of, and no others", async () => {
    const [unsent, running] = await receive(
      ["unsent.pdf", "running.pdf"].map((name) => ({
        name,
        mediaType: "application/pdf" as const,
        bytes: pdf,
      })),
      uploader,
    );
    await claimRun(running.id, "run-1");

    expect(await discard([unsent.id, running.id, "not-an-id"])).toEqual([
      unsent.id,
    ]);

    expect((await listInbox()).map((item) => item.name)).toEqual([
      "running.pdf",
    ]);
  });

  test("lists the newest documents, and every one that waits for a reviewer", async () => {
    const [waiting, older, newest] = await receive(
      ["waiting.pdf", "older.pdf", "newest.pdf"].map((name) => ({
        name,
        mediaType: "application/pdf" as const,
        bytes: pdf,
      })),
      uploader,
    );
    await updateItem(waiting.id, { status: "awaiting_review" });

    expect((await listInbox(1)).map((item) => item.id)).toEqual([
      newest.id,
      waiting.id,
    ]);
    expect(older.status).toBe("received");
  });

  test("writes each step's outcome and leaves the rest as it was", async () => {
    const [item] = await receive(
      [{ name: "invoice-1.pdf", mediaType: "application/pdf", bytes: pdf }],
      undefined,
    );

    await updateItem(item.id, { type: "invoice" });
    await updateItem(item.id, {
      status: "extracted",
      data: { vendor: "Acme Supplies Co.", total: 1551.35 },
      confidence: { vendor: 0.98, total: 0.55 },
      review: ["total"],
    });
    const waiting = await updateItem(item.id, { status: "awaiting_review" });

    expect(waiting).toMatchObject({
      uploader: null,
      status: "awaiting_review",
      type: "invoice",
      data: { vendor: "Acme Supplies Co.", total: 1551.35 },
      confidence: { vendor: 0.98, total: 0.55 },
      review: ["total"],
    });
    expect(waiting?.waitingSince).toEqual(expect.any(String));
  });

  test("finds the documents that have waited for a reviewer that long", async () => {
    const [old, recent, filed] = await receive(
      ["old.pdf", "recent.pdf", "filed.pdf"].map((name) => ({
        name,
        mediaType: "application/pdf" as const,
        bytes: pdf,
      })),
      uploader,
    );
    for (const item of [old, recent]) {
      await updateItem(item.id, { status: "awaiting_review" });
    }
    await query(
      `update inbox set waiting_since = now() - interval '30 hours',
         status = case when id = $2 then 'stored' else status end
       where id in ($1, $2)`,
      [old.id, filed.id],
    );

    expect((await waitingSince(24)).map((item) => item.name)).toEqual([
      "old.pdf",
    ]);
    expect((await waitingSince(0)).map((item) => item.name)).toEqual([
      "old.pdf",
      "recent.pdf",
    ]);
    // An answered document has had its review.
    await recordDecision(old.id, { decision: "reject", corrections: {} });
    expect(await waitingSince(24)).toEqual([]);
  });

  test("records a reviewer's answer once, and only on a document that waits", async () => {
    const [item] = await receive(
      [{ name: "invoice-1.pdf", mediaType: "application/pdf", bytes: pdf }],
      uploader,
    );
    const approve = {
      decision: "approve",
      corrections: { total: 1600 },
    } as const;

    expect(await recordDecision(item.id, approve)).toBeUndefined();
    await updateItem(item.id, { status: "awaiting_review" });
    expect(await recordDecision(item.id, approve)).toMatchObject(approve);
    expect(
      await recordDecision(item.id, { decision: "reject", corrections: {} }),
    ).toBeUndefined();
  });

  test("says when an answer waits on the row for the run", async () => {
    const [item] = await receive(
      [{ name: "invoice-1.pdf", mediaType: "application/pdf", bytes: pdf }],
      uploader,
    );
    await updateItem(item.id, { status: "awaiting_review" });
    expect((await getItem(item.id))?.answerWaiting).toBe(false);

    // Recorded, but its event hasn't gone out.
    await recordDecision(item.id, { decision: "approve", corrections: {} });
    expect((await getItem(item.id))?.answerWaiting).toBe(true);
    // Sent a moment ago: on its way to the run.
    await markReviewSent(item.id);
    expect((await getItem(item.id))?.answerWaiting).toBe(false);
    // Sent over a minute ago, and the run hasn't taken it.
    await query(
      `update inbox set review_sent_at = now() - interval '2 minutes'
       where id = $1`,
      [item.id],
    );
    expect((await getItem(item.id))?.answerWaiting).toBe(true);
  });

  test("expires a document only if no one answered it", async () => {
    const [answered, unanswered] = await receive(
      ["answered.pdf", "unanswered.pdf"].map((name) => ({
        name,
        mediaType: "application/pdf" as const,
        bytes: pdf,
      })),
      uploader,
    );
    for (const item of [answered, unanswered]) {
      await updateItem(item.id, { status: "awaiting_review" });
    }
    const approve = {
      decision: "approve",
      corrections: { total: 1600 },
    } as const;
    await recordDecision(answered.id, approve);

    expect(await expireUnanswered(answered.id)).toEqual(approve);
    expect((await getItem(answered.id))?.status).toBe("awaiting_review");
    expect(await expireUnanswered(unanswered.id)).toBeNull();
    expect((await getItem(unanswered.id))?.status).toBe("expired");
    // A review after the expiry finds the document no longer waiting.
    expect(await recordDecision(unanswered.id, approve)).toBeUndefined();
  });

  test("answers an id that isn't a document's without querying", async () => {
    await expect(expireUnanswered("abc")).resolves.toBeNull();
    await expect(fileRequest("abc", fields)).rejects.toThrow(
      "Document abc is not in the inbox.",
    );
  });

  test("lets one run claim a document", async () => {
    const [item] = await receive(
      [{ name: "invoice-1.pdf", mediaType: "application/pdf", bytes: pdf }],
      uploader,
    );

    expect(await claimRun(item.id, "run-1")).toBe(true);
    expect(await claimRun(item.id, "run-1")).toBe(true);
    expect(await claimRun(item.id, "run-2")).toBe(false);
    // A failed document is uploaded again, not rerun.
    await failItem(item.id, "Overloaded.");
    expect(await claimRun(item.id, "run-3")).toBe(false);
    expect(await claimRun("not-an-id", "run-4")).toBe(false);
  });

  test("records a failure, and keeps a filed document filed", async () => {
    const [unfiled, filed] = await receive(
      ["unfiled.pdf", "filed.pdf"].map((name) => ({
        name,
        mediaType: "application/pdf" as const,
        bytes: pdf,
      })),
      uploader,
    );
    const request = await fileRequest(filed.id, fields);
    if (!request.ok) throw new Error("The request was not filed.");
    await attachRecord(filed.id, {
      type: "invoice",
      data: {},
      confidence: {},
      review: [],
    });

    expect(await failItem(unfiled.id, "Overloaded.")).toMatchObject({
      status: "failed",
      error: "Overloaded.",
    });
    expect(await failItem(filed.id, "The notice failed.")).toMatchObject({
      status: "stored",
      error: "The notice failed.",
    });
  });

  test("files a document's request once, however often the step runs", async () => {
    const [item] = await receive(
      [{ name: "invoice-1.pdf", mediaType: "application/pdf", bytes: pdf }],
      uploader,
    );

    // 2 runs at once, then the same step again.
    const [first, twin] = await Promise.all([
      fileRequest(item.id, fields),
      fileRequest(item.id, fields),
    ]);
    const again = await fileRequest(item.id, fields);

    expect(first.ok && twin.ok && again.ok).toBe(true);
    if (!first.ok || !twin.ok || !again.ok) return;
    expect(twin.request.id).toBe(first.request.id);
    expect(again.request.id).toBe(first.request.id);
    expect(first.request).toMatchObject({ ...fields, status: "open" });
    expect((await listRequests()).map((request) => request.id)).toEqual([
      first.request.id,
    ]);
    expect((await getItem(item.id))?.requestId).toBe(first.request.id);
  });

  test("files nothing for a request that doesn't pass", async () => {
    const [item] = await receive(
      [{ name: "invoice-1.pdf", mediaType: "application/pdf", bytes: pdf }],
      uploader,
    );

    const filed = await fileRequest(item.id, { ...fields, title: " " });

    expect(filed.ok).toBe(false);
    expect(await listRequests()).toEqual([]);
  });

  test("keeps the record on the request once, and marks the document filed", async () => {
    const [item] = await receive(
      [{ name: "invoice-1.pdf", mediaType: "application/pdf", bytes: pdf }],
      uploader,
    );
    await expect(
      attachRecord(item.id, {
        type: "invoice",
        data: {},
        confidence: {},
        review: [],
      }),
    ).rejects.toThrow("has no request");
    const filed = await fileRequest(item.id, fields);
    if (!filed.ok) throw new Error("The request was not filed.");
    const document = {
      type: "invoice" as const,
      data: { vendor: "Acme Supplies Co.", total: 1551.35 },
      confidence: { vendor: 0.98, total: 0.55 },
      review: [],
    };

    const [stored] = await Promise.all([
      attachRecord(item.id, document),
      attachRecord(item.id, document),
    ]);
    // Whatever the status says later, the record is there.
    await updateItem(item.id, { status: "extracted" });
    await attachRecord(item.id, document);

    expect(stored).toMatchObject({ status: "stored", ...document });
    const documents = await listDocuments(filed.request.id);
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({ name: "invoice-1.pdf", ...document });
  });
});

describe("a review's rounds", () => {
  async function waiting() {
    const [item] = await receive(
      [{ name: "invoice-1.pdf", mediaType: "application/pdf", bytes: pdf }],
      uploader,
    );
    if (!item) throw new Error("No item");
    await updateItem(item.id, {
      status: "awaiting_review",
      type: "invoice",
      data: { total: 4000 },
      review: ["total"],
    });
    return item;
  }

  test("record an answer only for the round its form showed", async () => {
    const item = await waiting();

    expect(
      await recordDecision(
        item.id,
        { decision: "approve", corrections: {} },
        2,
      ),
    ).toBeUndefined();
    expect(
      await recordDecision(item.id, { decision: "approve", corrections: {} }),
    ).toMatchObject({ decision: "approve", reviewRound: 1 });
  });

  test("open the next round once, keeping an answer given in it", async () => {
    const item = await waiting();
    await recordDecision(item.id, {
      decision: "approve",
      corrections: { total: 6000 },
    });
    const next = {
      from: 1,
      data: { total: 6000 },
      review: ["total"],
      held: [],
    };

    expect(await reopenReview(item.id, next)).toMatchObject({
      reviewRound: 2,
      decision: null,
      data: { total: 6000 },
    });
    // Answered in round 2, then the reopen runs again: the answer stays.
    await recordDecision(item.id, { decision: "reject", corrections: {} }, 2);
    expect(await reopenReview(item.id, next)).toMatchObject({
      reviewRound: 2,
      decision: "reject",
    });
  });

  test("mark a round's answer sent, and no later round's", async () => {
    const item = await waiting();
    await reopenReview(item.id, {
      from: 1,
      data: { total: 6000 },
      review: ["total"],
      held: [],
    });

    // Word of round 1's answer comes late.
    await markReviewSent(item.id, 1);
    expect(await getItem(item.id)).toMatchObject({ reviewSentAt: null });
    await markReviewSent(item.id, 2);
    expect(await getItem(item.id)).toMatchObject({
      reviewSentAt: expect.any(String),
    });
  });
});

describe("the outbox", () => {
  test("sends a keyed message once, however often its step runs", async () => {
    const first = await notify(
      "reviewers",
      "invoice-1.pdf needs a review.",
      "/admin/inbox",
      "inbox-1:review",
    );
    const again = await notify(
      "reviewers",
      "invoice-1.pdf needs a review.",
      "/admin/inbox",
      "inbox-1:review",
    );

    expect(again.id).toBe(first.id);
    expect(await listNotifications()).toHaveLength(1);
  });

  test("cuts a message to what the table keeps", async () => {
    const sent = await notify("uploader", `Failed: ${"x".repeat(5_000)}`);

    expect(sent.message).toHaveLength(MAX_MESSAGE);
    expect(sent.message.endsWith("…")).toBe(true);
  });

  test("keeps each message, newest first", async () => {
    await notify("reviewers", "invoice-1.pdf needs a review.", "/admin/inbox");
    await notify("team:finance", "Still open after a week.");

    expect(
      (await listNotifications()).map(({ recipient, message, link }) => ({
        recipient,
        message,
        link,
      })),
    ).toEqual([
      {
        recipient: "team:finance",
        message: "Still open after a week.",
        link: null,
      },
      {
        recipient: "reviewers",
        message: "invoice-1.pdf needs a review.",
        link: "/admin/inbox",
      },
    ]);
  });
});
