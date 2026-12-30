import { beforeEach, describe, expect, test, vi } from "vitest";
import { submitDocument, submitRequest } from "@/app/requests/actions";
import type { RequestFormState } from "@/components/organisms/request-form";
import { inngest } from "@/inngest/client";
import { track } from "@/lib/analytics";
import { config } from "@/lib/config";
import { query } from "@/lib/db";
import { ingest, InvoiceHeld } from "@/lib/documents";
import { listInbox } from "@/lib/inbox";
import { createRequest, listRequests } from "@/lib/requests";

const initial: RequestFormState = {
  errors: {},
  values: { title: "", details: "", team: "", priority: "normal" },
};

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

// track() posts to PostHog after a real response, which a test doesn't have.
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

// The documents' own tests script the model; here ingest stands in, on a
// model named by size.
vi.mock("@/lib/routing", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/routing")>()),
  modelFor: vi.fn(() => "small-model"),
}));
vi.mock("@/lib/documents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/documents")>()),
  ingest: vi.fn(),
}));

// The visitor cookie needs a request; the uploader is this visitor.
const visitor = "0b7c3f7e-5a3b-4f6e-9a51-5d8c2f3b4a10";
vi.mock("@/lib/visitor", () => ({ visitorId: vi.fn(async () => visitor) }));

// No engine runs in the tests, so the client's send is a spy.
const send = vi.spyOn(inngest, "send");

beforeEach(async () => {
  await query("delete from requests");
  await query("delete from inbox");
  send.mockReset();
  send.mockResolvedValue({ ids: [] });
  vi.mocked(track).mockClear();
});

describe("submitRequest", () => {
  test("files a valid request and redirects to the list", async () => {
    const submit = submitRequest(
      initial,
      form({
        title: "Desk chair",
        details: "",
        team: "operations",
        priority: "low",
      }),
    );

    // redirect() throws a NEXT_REDIRECT error that Next.js turns into a 303.
    await expect(submit).rejects.toMatchObject({
      digest: expect.stringContaining(";/requests;"),
    });
    const [request] = await listRequests();
    expect(request.title).toBe("Desk chair");
    expect(track).toHaveBeenCalledExactlyOnceWith("request_submitted", {
      requestId: request.id,
      team: "operations",
      priority: "low",
    });
  });

  test("returns field errors and the typed values for invalid input", async () => {
    const state = await submitRequest(
      initial,
      form({
        title: "  ",
        details: "Some context",
        team: "",
        priority: "normal",
      }),
    );

    expect(state.errors.title).toEqual(["Enter a title."]);
    expect(state.errors.team).toEqual(["Pick a team."]);
    expect(state.values).toEqual({
      title: "  ",
      details: "Some context",
      team: "",
      priority: "normal",
    });
    expect(await listRequests()).toEqual([]);
    // The field names only, never the typed values.
    expect(track).toHaveBeenCalledExactlyOnceWith("request_submit_failed", {
      fields: "team,title",
      priority: "normal",
    });
  });

  test("sends the team and priority with a failure when they passed", async () => {
    await submitRequest(
      initial,
      form({ title: "   ", details: "", team: "it", priority: "high" }),
    );

    expect(track).toHaveBeenCalledExactlyOnceWith("request_submit_failed", {
      fields: "title",
      team: "it",
      priority: "high",
    });
  });
});

describe("submitDocument", () => {
  function upload(file: File) {
    const data = new FormData();
    data.set("document", file);
    return data;
  }
  const pdf = () =>
    new File(
      [new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])],
      "invoice-1.pdf",
      {
        type: "application/pdf",
      },
    );

  beforeEach(() => {
    vi.mocked(ingest).mockReset();
  });

  test("files the document, then opens its request", async () => {
    const created = await createRequest({
      title: "Pay Acme Supplies Co. invoice INV-4471, USD 1,551.35",
      team: "finance",
    });
    if (!created.ok) throw new Error("The request was not filed.");
    const { request } = created;
    vi.mocked(ingest).mockResolvedValue({
      request,
      document: {
        id: crypto.randomUUID(),
        requestId: request.id,
        type: "invoice",
        name: "invoice-1.pdf",
        data: {},
        confidence: {},
        review: [],
        createdAt: new Date().toISOString(),
      },
    });

    const submit = submitDocument({}, upload(pdf()));

    await expect(submit).rejects.toMatchObject({
      digest: expect.stringContaining(`;/requests/${request.id};`),
    });
    expect(ingest).toHaveBeenCalledExactlyOnceWith(
      {
        kind: "file",
        data: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
        mediaType: "application/pdf",
      },
      "invoice-1.pdf",
      "small-model",
    );
    expect(track).toHaveBeenCalledExactlyOnceWith("request_submitted", {
      requestId: request.id,
      team: "finance",
      priority: "normal",
      channel: "document",
    });
  });

  test("says it couldn't read a file whose bytes don't come", async () => {
    const read = vi
      .spyOn(File.prototype, "arrayBuffer")
      .mockRejectedValueOnce(new Error("The upload broke off."));

    expect(await submitDocument({}, upload(pdf()))).toEqual({
      error: "WorkBot couldn't read invoice-1.pdf: The upload broke off.",
    });
    expect(ingest).not.toHaveBeenCalled();
    read.mockRestore();
  });

  test("keeps an invoice the rules flag in the inbox, then opens the inbox", async () => {
    vi.mocked(ingest).mockRejectedValue(
      new InvoiceHeld(
        [
          {
            rule: "invoice-over-5000",
            field: "total",
            for: "finance",
            reason: "over $5,000, which the finance lead approves",
          },
        ],
        {
          type: "invoice",
          data: { currency: "USD", total: 6200 },
          confidence: { currency: 0.95, total: 0.95 },
          review: [],
        },
      ),
    );

    await expect(submitDocument({}, upload(pdf()))).rejects.toMatchObject({
      digest: expect.stringContaining(";/admin/inbox;"),
    });
    const [item] = await listInbox();
    expect(item).toMatchObject({
      name: "invoice-1.pdf",
      status: "received",
      uploader: visitor,
      held: [expect.objectContaining({ rule: "invoice-over-5000" })],
      // With the reading that raised the flag, for the run to take.
      type: "invoice",
      data: { currency: "USD", total: 6200 },
    });
    expect(send).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({
        data: { id: item?.id, sender: expect.any(String) },
      }),
    ]);
    expect(await listRequests()).toEqual([]);
    expect(track).not.toHaveBeenCalled();
  });

  test.each([
    [
      "a file of the wrong type",
      new File(["a note"], "note.txt", { type: "text/plain" }),
      "note.txt isn't a format WorkBot reads: PDF, PNG, JPEG, WebP or Word (.docx).",
    ],
    [
      "an empty file",
      new File([], "invoice.pdf", { type: "application/pdf" }),
      "Choose a PDF, an image or a Word file to file.",
    ],
  ])("turns down %s without reading it", async (_, file, error) => {
    expect(await submitDocument({}, upload(file))).toEqual({ error });
    expect(ingest).not.toHaveBeenCalled();
  });

  test("turns down a PDF over the limit without reading it", async () => {
    const big = new File(
      [new Uint8Array(config.uploadLimitBytes + 1)],
      "big.pdf",
      {
        type: "application/pdf",
      },
    );

    expect(await submitDocument({}, upload(big))).toEqual({
      error: `big.pdf is over ${config.uploadLimitBytes / 1_000_000} MB, the most WorkBot reads here.`,
    });
    expect(ingest).not.toHaveBeenCalled();
  });

  test("shows a long, multi-line file name on one short line", async () => {
    const name = "a\n".repeat(300) + ".txt";
    const wrongType = new File(["a note"], name, { type: "text/plain" });

    const { error } = await submitDocument({}, upload(wrongType));

    expect(error).not.toContain("\n");
    expect(error?.length).toBeLessThan(300);
  });

  test("cleans the file name when a document couldn't be read", async () => {
    vi.mocked(ingest).mockRejectedValue(new Error("The model is overloaded."));
    const name = "a\n".repeat(300) + ".pdf";
    const file = new File(
      [new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])],
      name,
      {
        type: "application/pdf",
      },
    );

    const { error } = await submitDocument({}, upload(file));

    expect(error).not.toContain("\n");
    expect(error?.length).toBeLessThan(300);
  });

  test("says why a document couldn't be read", async () => {
    vi.mocked(ingest).mockRejectedValue(new Error("The model is overloaded."));

    expect(await submitDocument({}, upload(pdf()))).toEqual({
      error: "WorkBot couldn't read invoice-1.pdf: The model is overloaded.",
    });
    expect(track).not.toHaveBeenCalled();
  });
});
