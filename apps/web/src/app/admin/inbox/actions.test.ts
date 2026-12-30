import { refresh } from "next/cache";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  review,
  runReminders,
  uploadDocuments,
} from "@/app/admin/inbox/actions";
import { inngest } from "@/inngest/client";
import * as inbox from "@/lib/inbox";
import { query } from "@/lib/db";
import {
  claimRun,
  getItem,
  listInbox,
  receive,
  reopenReview,
  updateItem,
} from "@/lib/inbox";

// refresh() only works inside a Server Action that Next.js runs. The
// queries still need the real io().
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  refresh: vi.fn(),
}));

// The visitor cookie needs a request; the uploader is this visitor.
const visitor = "0b7c3f7e-5a3b-4f6e-9a51-5d8c2f3b4a10";
vi.mock("@/lib/visitor", () => ({ visitorId: vi.fn(async () => visitor) }));

// No engine runs in the tests, so the client's send is a spy.
const send = vi.spyOn(inngest, "send");

function upload(...files: File[]) {
  const data = new FormData();
  for (const file of files) data.append("documents", file);
  return data;
}

// A file opening with a PDF's signature, which is how WorkBot reads its type.
function pdf(name: string, size = 8) {
  const bytes = new Uint8Array(Math.max(size, 5));
  bytes.set([0x25, 0x50, 0x44, 0x46, 0x2d]);
  return new File([bytes], name, { type: "application/pdf" });
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

beforeEach(async () => {
  await query("delete from inbox");
  vi.mocked(refresh).mockReset();
  send.mockReset();
  send.mockResolvedValue({ ids: [] });
});

describe("uploadDocuments", () => {
  test("keeps the batch and sends one event per document", async () => {
    const state = await uploadDocuments(
      {},
      upload(
        pdf("invoice-1.pdf"),
        new File([new Uint8Array(PNG)], "form.png", { type: "image/png" }),
      ),
    );

    expect(state).toEqual({});
    const items = await listInbox();
    expect(
      items.map(({ name, status, uploader }) => ({ name, status, uploader })),
    ).toEqual([
      { name: "form.png", status: "received", uploader: visitor },
      { name: "invoice-1.pdf", status: "received", uploader: visitor },
    ]);
    expect(send).toHaveBeenCalledOnce();
    const [events] = send.mock.calls[0];
    expect(events).toEqual(
      [...items].reverse().map((item) =>
        expect.objectContaining({
          name: "document/received",
          data: { id: item.id, sender: visitor },
          id: `received-${item.id}`,
        }),
      ),
    );
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("turns down an empty upload, too many files, a wrong type or too much at once", async () => {
    const tooMany = Array.from({ length: 11 }, (_, index) =>
      pdf(`${index}.pdf`),
    );

    expect(await uploadDocuments({}, upload())).toEqual({
      error: "Choose the PDFs, images or Word files to upload.",
    });
    expect(await uploadDocuments({}, upload(...tooMany))).toEqual({
      error: "Upload up to 10 documents at once; these are 11.",
    });
    expect(
      await uploadDocuments(
        {},
        upload(new File(["hello"], "notes.txt", { type: "text/plain" })),
      ),
    ).toEqual({
      error:
        "notes.txt isn't a format WorkBot reads: PDF, PNG, JPEG, WebP or Word (.docx).",
    });
    expect(
      await uploadDocuments(
        {},
        upload(pdf("a.pdf", 30_000_000), pdf("b.pdf", 30_000_000)),
      ),
    ).toEqual({
      error:
        "These are over 50 MB together, the most WorkBot takes at once here.",
    });
    expect(await listInbox()).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  test("says to check the inbox when the batch's cleanup fails too", async () => {
    send.mockRejectedValue(new Error("The engine is down."));
    const discard = vi
      .spyOn(inbox, "discard")
      .mockRejectedValueOnce(new Error("The database is down."));

    expect(await uploadDocuments({}, upload(pdf("invoice-1.pdf")))).toEqual({
      error:
        "WorkBot couldn't tell whether it kept it (The engine is down., and the cleanup failed too: The database is down.): check the inbox below before uploading again.",
    });
    discard.mockRestore();
  });

  test("discards the batch when the engine can't be told", async () => {
    send.mockRejectedValue(new Error("connect ECONNREFUSED 127.0.0.1:8288"));

    const state = await uploadDocuments({}, upload(pdf("invoice-1.pdf")));

    expect(state).toEqual({
      error:
        "WorkBot couldn't start reading it, so nothing was kept: connect ECONNREFUSED 127.0.0.1:8288",
    });
    expect(await listInbox()).toEqual([]);
  });
});

describe("uploadDocuments, when the send fails after a run began", () => {
  test("keeps and names the documents a run claimed", async () => {
    // The engine took the first event and its run claimed the document
    // before the send's answer was lost.
    send.mockImplementation(async (events) => {
      const [first] = events as { data: { id: string } }[];
      await claimRun(first.data.id, "run-1");
      throw new Error("socket hang up");
    });

    const state = await uploadDocuments(
      {},
      upload(pdf("invoice-1.pdf"), pdf("invoice-2.pdf")),
    );

    expect(state).toEqual({
      error:
        "WorkBot couldn't confirm it started reading them (socket hang up). It is reading invoice-1.pdf, shown below, so upload only the others again.",
    });
    expect((await listInbox()).map((item) => item.name)).toEqual([
      "invoice-1.pdf",
    ]);
    expect(refresh).toHaveBeenCalledOnce();
  });
});

describe("review", () => {
  async function waiting() {
    const [item] = await receive(
      [
        {
          name: "invoice-1.pdf",
          mediaType: "application/pdf",
          bytes: new Uint8Array(4),
        },
      ],
      visitor,
    );
    await updateItem(item.id, {
      status: "awaiting_review",
      type: "invoice",
      data: {
        vendor: "Acme Supplies Co.",
        vendorEmail: null,
        vendorPhone: null,
        number: "INV-4471",
        issued: "2026-12-01",
        due: "2026-12-31",
        currency: "USD",
        lines: [],
        subtotal: 1449.86,
        tax: 101.49,
        total: 1551.35,
        terms: "Net 30",
        paid: false,
      },
      review: ["due", "total"],
    });
    return item;
  }

  function answer(fields: Record<string, string>) {
    const data = new FormData();
    for (const [name, value] of Object.entries(fields)) data.set(name, value);
    return data;
  }

  test("records an approval with its corrections, then sends it", async () => {
    const item = await waiting();

    const state = await review(
      {},
      answer({
        id: item.id,
        decision: "approve",
        "field.due": "2027-01-15",
        "field.total": "1551.35",
      }),
    );

    expect(state).toEqual({});
    expect(await getItem(item.id)).toMatchObject({
      decision: "approve",
      corrections: { due: "2027-01-15" },
      reviewSentAt: expect.any(String),
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        name: "document/reviewed",
        data: {
          id: item.id,
          decision: "approve",
          corrections: { due: "2027-01-15" },
          round: 1,
        },
        // Each round's answer an event of its own.
        id: `reviewed-${item.id}-1`,
      }),
    );
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("takes no answer from a form of an earlier round of review", async () => {
    const item = await waiting();
    // A correction raised a flag, which opened the review again.
    await reopenReview(item.id, {
      from: 1,
      data: (await getItem(item.id))?.data ?? {},
      review: ["total"],
      held: [],
    });

    expect(
      await review(
        {},
        answer({ id: item.id, round: "1", decision: "approve" }),
      ),
    ).toEqual({
      error:
        "This document was opened again for another review: reload the page to see what it asks now.",
    });
    expect(await getItem(item.id)).toMatchObject({ decision: null });

    // The new round's form is answered, with its round on the event.
    await review({}, answer({ id: item.id, round: "2", decision: "reject" }));
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        data: expect.objectContaining({ round: 2 }),
        id: `reviewed-${item.id}-2`,
      }),
    );
  });

  test("records a rejection without its corrections", async () => {
    const item = await waiting();

    await review(
      {},
      answer({ id: item.id, decision: "reject", "field.due": "2027-01-15" }),
    );

    expect(await getItem(item.id)).toMatchObject({
      decision: "reject",
      corrections: {},
    });
  });

  test("turns down a correction that doesn't fit, a bad input, and a second answer", async () => {
    const item = await waiting();

    expect(
      await review(
        {},
        answer({
          id: item.id,
          decision: "approve",
          "field.due": "2027-01-15",
          "field.total": "lots",
        }),
      ),
    ).toEqual({
      error: "Total must be a number, such as 1,551.35.",
      // What was typed comes back, the valid correction too.
      values: { "field.due": "2027-01-15", "field.total": "lots" },
    });
    expect(
      await review({}, answer({ id: item.id, decision: "maybe" })),
    ).toEqual({ error: "That review didn't name a document and a decision." });
    expect(
      await review({}, answer({ id: "not-an-id", decision: "approve" })),
    ).toEqual({ error: "That review didn't name a document and a decision." });
    expect(send).not.toHaveBeenCalled();

    await review({}, answer({ id: item.id, decision: "reject" }));
    expect(
      await review({}, answer({ id: item.id, decision: "approve" })),
    ).toEqual({ error: "This document has its answer already." });
  });

  test("keeps the answer when the event can't be sent", async () => {
    const item = await waiting();
    send.mockRejectedValue(new Error("The engine is down."));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const state = await review({}, answer({ id: item.id, decision: "reject" }));

    // The row says the answer didn't go out, which the inbox shows after
    // the refresh.
    expect(state).toEqual({});
    expect(await getItem(item.id)).toMatchObject({
      decision: "reject",
      reviewSentAt: null,
    });
    expect(refresh).toHaveBeenCalledOnce();
  });
});

describe("runReminders", () => {
  test("sends the event the reminders start on, and says so", async () => {
    const state = await runReminders();

    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: "reminders/requested", data: {} }),
    );
    expect(state).toEqual({
      done: "The reminders are running; their messages show up in the outbox.",
      at: expect.any(Number),
    });
  });

  test("says when the engine can't be told", async () => {
    send.mockRejectedValue(new Error("fetch failed"));

    expect(await runReminders()).toEqual({
      error: "WorkBot couldn't start the reminders: fetch failed",
    });
  });
});
