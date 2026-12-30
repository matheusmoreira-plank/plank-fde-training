import { strToU8, zipSync } from "fflate";
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { inngest } from "@/inngest/client";
import { track } from "@/lib/analytics";
import { config } from "@/lib/config";
import { query } from "@/lib/db";
import { listDocuments } from "@/lib/document-store";
import { docxFrom } from "@/lib/docx";
import { DOCX } from "@/lib/files";
import * as inbox from "@/lib/inbox";
import { getItem } from "@/lib/inbox";
import { listRequests } from "@/lib/requests";
import { POST } from "./route";
import { documentResponse, errorResponse, heldResponse } from "./types";
import { bearer } from "@/lib/fixtures/auth";

// The route runs on a mock small model, which gives the replies in
// `replies` in turn and keeps each prompt, and the config has a key, so no
// request leaves.
let replies: string[] = [];
const prompts: unknown[] = [];
vi.mock("@ai-sdk/anthropic", async () => {
  const { MockLanguageModelV4 } = await import("ai/test");
  const model = new MockLanguageModelV4({
    doGenerate: async ({ prompt }) => {
      prompts.push(prompt);
      return {
        content: [{ type: "text", text: replies.shift() ?? "" }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: {
            total: 10,
            noCache: 10,
            cacheRead: undefined,
            cacheWrite: undefined,
          },
          outputTokens: { total: 5, text: 5, reasoning: undefined },
        },
        warnings: [],
      };
    },
  });
  return { createAnthropic: () => () => model };
});

vi.mock("@/lib/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/config")>();
  return {
    config: {
      ...actual.config,
      anthropicApiKey: "test-key",
      chat: { provider: "anthropic", model: undefined },
    },
  };
});

// track() posts to PostHog after a real response, which a test doesn't have.
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

const email = {
  from: "Dana Ortiz <dana.ortiz@lisbonclinic.example>",
  to: ["support@workbot.example"],
  subject: "Order 58214 arrived damaged",
  intent: "complaint",
  actions: ["Send 2 replacement monitors"],
  urgency: "high",
};

const invoice = {
  vendor: "Acme Supplies Co.",
  vendorEmail: null,
  vendorPhone: null,
  number: "INV-4471",
  issued: "2026-12-01",
  due: "2026-12-31",
  currency: "USD",
  lines: [],
  subtotal: null,
  tax: null,
  total: 1551.35,
  terms: "Net 30",
  paid: false,
};

// Each request signs in as an agent, with a real key (src/lib/auth.ts).
let auth: Record<string, string> = {};
beforeAll(async () => {
  auth = await bearer("agent");
});

function read(kind: string, data: object) {
  return [
    JSON.stringify({
      data: { kind },
      confidence: [{ field: "kind", score: 1 }],
    }),
    JSON.stringify({
      data,
      confidence: Object.keys(data).map((field) => ({ field, score: 0.9 })),
    }),
  ];
}

function postJson(body: string) {
  return POST(
    new Request("http://localhost/api/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...auth },
      body,
    }),
  );
}

function postFile(file: File) {
  const form = new FormData();
  form.set("document", file);
  return POST(
    new Request("http://localhost/api/documents", {
      method: "POST",
      headers: auth,
      body: form,
    }),
  );
}

// No engine runs in the tests, so the client's send is a spy.
const send = vi.spyOn(inngest, "send");

beforeEach(async () => {
  await query("delete from requests");
  await query("delete from inbox");
  send.mockReset();
  replies = [];
  prompts.length = 0;
  vi.mocked(track).mockClear();
});

describe("POST /api/documents", () => {
  test("files pasted text as a request, with its record", async () => {
    replies = read("email", email);

    const response = await postJson(
      JSON.stringify({
        text: "From: Dana Ortiz… Our order 58214 arrived damaged.",
      }),
    );

    expect(response.status).toBe(201);
    const { request, document } = documentResponse.parse(await response.json());
    expect(request).toMatchObject({
      title: "Order 58214 arrived damaged",
      team: "support",
      priority: "high",
    });
    expect(document).toMatchObject({
      type: "email",
      name: "Pasted text",
      data: email,
      review: [],
    });
    expect(await listDocuments(request.id)).toEqual([document]);
    expect(track).toHaveBeenCalledExactlyOnceWith("request_submitted", {
      requestId: request.id,
      team: "support",
      priority: "high",
      channel: "document",
    });
  });

  test("files a PDF sent as form data, which reaches the model whole", async () => {
    replies = read("invoice", invoice);
    const pdf = new File(
      [new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])],
      "invoice-1.pdf",
      {
        type: "application/pdf",
      },
    );

    const response = await postFile(pdf);

    expect(response.status).toBe(201);
    const { request, document } = documentResponse.parse(await response.json());
    expect(request.title).toBe(
      "Pay Acme Supplies Co. invoice INV-4471, USD 1,551.35",
    );
    expect(request.team).toBe("finance");
    expect(document.name).toBe("invoice-1.pdf");
    expect(JSON.stringify(prompts[1])).toContain(
      '"mediaType":"application/pdf"',
    );
  });

  test("reads a PDF named as an image by its bytes, as a PDF", async () => {
    replies = read("invoice", invoice);

    const response = await postFile(
      new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], "scan.png", {
        type: "image/png",
      }),
    );

    expect(response.status).toBe(201);
    expect(JSON.stringify(prompts[1])).toContain(
      '"mediaType":"application/pdf"',
    );
  });

  test("files a Word contract from its text, with its changes marked", async () => {
    replies = read("contract", {
      title: "Subscription Agreement",
      parties: [
        { name: "Fernsby Supply Co.", role: "customer" },
        { name: "Lumen Analytics Inc.", role: "provider" },
      ],
      effective: "2027-01-01",
      end: null,
      renewal: null,
      obligations: [],
      termination: { noticeDays: 60, causes: [] },
      governingLaw: "California",
      changes: [
        { kind: "deletion", text: "Delaware" },
        { kind: "insertion", text: "California" },
      ],
    });

    const response = await postFile(
      new File(
        [docxFrom(["Governed by the laws of [-Delaware-][+California+]."])],
        "agreement.docx",
      ),
    );

    expect(response.status).toBe(201);
    const { request, document } = documentResponse.parse(await response.json());
    expect(document.path).toBe("text");
    expect(document.review).toContain("changes");
    expect(request.team).toBe("operations");
    expect(request.title).toContain("2 tracked changes");
    expect(JSON.stringify(prompts[1])).toContain(
      "Governed by the laws of [-Delaware-][+California+].",
    );
  });

  test.each([
    ["a body that isn't JSON", () => postJson("{")],
    [
      "text and a url both",
      () =>
        postJson(
          JSON.stringify({
            text: "A long enough text.",
            url: "https://example.com/",
          }),
        ),
    ],
    ["neither", () => postJson(JSON.stringify({}))],
    [
      "a private address",
      () => postJson(JSON.stringify({ url: "http://192.168.1.20/invoice" })),
    ],
    [
      "a text too short to be a document",
      () => postJson(JSON.stringify({ text: "Hi" })),
    ],
    [
      "a file of the wrong type",
      () => postFile(new File(["a note"], "note.txt", { type: "text/plain" })),
    ],
    [
      "an empty file",
      () => postFile(new File([], "invoice.pdf", { type: "application/pdf" })),
    ],
    [
      "a text file named as a Word document",
      () =>
        postFile(new File(["Just a note."], "contract.docx", { type: DOCX })),
    ],
    [
      "a broken archive, which opens as a zip",
      () =>
        postFile(
          new File(["PK\u0003\u0004 not really an archive"], "contract.docx", {
            type: DOCX,
          }),
        ),
    ],
    [
      "a Word file whose document part isn't Word's",
      () =>
        postFile(
          new File(
            [zipSync({ "word/document.xml": strToU8("not xml at all") })],
            "contract.docx",
          ),
        ),
    ],
    [
      "a spreadsheet, which goes to /admin/sheets",
      () =>
        postFile(
          new File(
            [zipSync({ "xl/workbook.xml": strToU8("<workbook/>") })],
            "orders.xlsx",
          ),
        ),
    ],
  ])("turns down %s with 400, and files nothing", async (_, send) => {
    const response = await send();

    expect(response.status).toBe(400);
    errorResponse.parse(await response.json());
    expect(prompts).toEqual([]);
    expect(await listRequests()).toEqual([]);
  });

  test("keeps an invoice the rules flag in the inbox for a reviewer, and files nothing", async () => {
    replies = read("invoice", { ...invoice, total: 6200 });
    send.mockResolvedValue({ ids: [] });

    const response = await postFile(
      new File(
        [new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])],
        "invoice-9.pdf",
        {
          type: "application/pdf",
        },
      ),
    );

    expect(response.status).toBe(202);
    const { held } = heldResponse.parse(await response.json());
    expect(held).toMatchObject({
      name: "invoice-9.pdf",
      reason:
        "Its total is flagged for Finance: over $5,000, which the finance lead approves. A reviewer checks it before it is filed.",
    });
    // Its flag goes with it, for the run to ask a reviewer whatever.
    expect(await getItem(held.id)).toMatchObject({
      status: "received",
      held: [expect.objectContaining({ rule: "invoice-over-5000" })],
      // With the rule's change, as the audit's start.
      applied: [expect.objectContaining({ field: "review", to: ["total"] })],
    });
    expect(send).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({
        name: "document/received",
        data: { id: held.id },
      }),
    ]);
    expect(await listRequests()).toEqual([]);
    expect(track).not.toHaveBeenCalled();
  });

  test("answers 503 when the inbox can't keep a flagged invoice", async () => {
    replies = read("invoice", { ...invoice, total: 6200 });
    const receive = vi
      .spyOn(inbox, "receive")
      .mockRejectedValueOnce(new Error("The database is down."));

    const response = await postFile(
      new File(
        [new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])],
        "invoice-9.pdf",
        {
          type: "application/pdf",
        },
      ),
    );

    expect(response.status).toBe(503);
    // An insert whose answer was lost may have been kept.
    expect(errorResponse.parse(await response.json()).error).toContain(
      "WorkBot couldn't tell whether it kept it for the reviewer (The database is down.): check /admin/inbox before sending it again.",
    );
    // Its run is started anyway, for a row the insert may have kept; with
    // none, it ends as a discarded document's does.
    expect(send).toHaveBeenCalledOnce();
    expect(await inbox.listInbox()).toEqual([]);
    receive.mockRestore();
  });

  test("starts the run of a document kept though the insert's answer was lost", async () => {
    replies = read("invoice", { ...invoice, total: 6200 });
    send.mockResolvedValue({ ids: [] });
    const actual = inbox.receive;
    const receive = vi
      .spyOn(inbox, "receive")
      .mockImplementationOnce(async (...args) => {
        await actual(...args);
        throw new Error("The connection dropped.");
      });

    const response = await postFile(
      new File(
        [new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])],
        "invoice-9.pdf",
        {
          type: "application/pdf",
        },
      ),
    );

    expect(response.status).toBe(503);
    // The row was kept, and its run started: it isn't left waiting.
    const [item] = await inbox.listInbox();
    expect(send).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ data: { id: item?.id } }),
    ]);
    receive.mockRestore();
  });

  test("discards a document an insert kept, unread, when its run can't start", async () => {
    replies = read("invoice", { ...invoice, total: 6200 });
    send.mockRejectedValue(new Error("The engine is down."));
    const actual = inbox.receive;
    const receive = vi
      .spyOn(inbox, "receive")
      .mockImplementationOnce(async (...args) => {
        await actual(...args);
        throw new Error("The connection dropped.");
      });

    const response = await postFile(
      new File(
        [new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])],
        "invoice-9.pdf",
        {
          type: "application/pdf",
        },
      ),
    );

    expect(response.status).toBe(503);
    // No run claimed it, so it was discarded rather than left waiting.
    expect(await inbox.listInbox()).toEqual([]);
    receive.mockRestore();
  });

  test("answers 503 when neither the send nor its cleanup goes through", async () => {
    replies = read("invoice", { ...invoice, total: 6200 });
    send.mockRejectedValueOnce(new Error("The engine is down."));
    const discard = vi
      .spyOn(inbox, "discard")
      .mockRejectedValueOnce(new Error("The database is down."));

    const response = await postFile(
      new File(
        [new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])],
        "invoice-9.pdf",
        {
          type: "application/pdf",
        },
      ),
    );

    expect(response.status).toBe(503);
    // Whether it was kept can't be told: the inbox is to be checked first.
    expect(errorResponse.parse(await response.json()).error).toContain(
      "WorkBot couldn't tell whether it kept it for the reviewer (The engine is down., and the cleanup failed too: The database is down.): check /admin/inbox before sending it again.",
    );
    discard.mockRestore();
  });

  test("turns down a flagged invoice sent as text with 409, as the inbox holds files", async () => {
    replies = read("invoice", { ...invoice, total: 6200 });

    const response = await postJson(
      JSON.stringify({ text: "Acme Supplies Co. Invoice INV-4471, USD 6,200" }),
    );

    expect(response.status).toBe(409);
    expect(errorResponse.parse(await response.json()).error).toBe(
      "Its total is flagged for Finance: over $5,000, which the finance lead approves. A reviewer checks it before it is filed. Upload the invoice as a file to /admin/inbox, where it waits for the reviewer.",
    );
    expect(send).not.toHaveBeenCalled();
    expect(await listRequests()).toEqual([]);
  });

  test("reads form data whatever the case of its content type", async () => {
    replies = read("invoice", invoice);
    const form = new FormData();
    form.set(
      "document",
      new File(
        [new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])],
        "invoice-1.pdf",
        {
          type: "application/pdf",
        },
      ),
    );
    const sample = new Request("http://localhost/api/documents", {
      method: "POST",
      body: form,
    });
    const contentType = sample.headers.get("content-type") ?? "";

    const response = await POST(
      new Request("http://localhost/api/documents", {
        method: "POST",
        headers: {
          ...auth,
          "Content-Type": contentType.replace(
            "multipart/form-data",
            "Multipart/Form-Data",
          ),
        },
        body: await sample.arrayBuffer(),
      }),
    );

    expect(response.status).toBe(201);
  });

  test("turns down a file over the limit with 400, and calls no model", async () => {
    const limit = config.uploadLimitBytes;
    config.uploadLimitBytes = 3;
    try {
      const response = await postFile(
        new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], "big.pdf", {
          type: "application/pdf",
        }),
      );

      expect(response.status).toBe(400);
      errorResponse.parse(await response.json());
      expect(prompts).toEqual([]);
      expect(await listRequests()).toEqual([]);
    } finally {
      config.uploadLimitBytes = limit;
    }
  });

  test("answers 503 with no key, and calls no model", async () => {
    const key = config.anthropicApiKey;
    config.anthropicApiKey = undefined;
    try {
      const response = await postJson(
        JSON.stringify({ text: "From: Dana Ortiz, about order 58214." }),
      );

      expect(response.status).toBe(503);
      errorResponse.parse(await response.json());
      expect(prompts).toEqual([]);
      expect(await listRequests()).toEqual([]);
    } finally {
      config.anthropicApiKey = key;
    }
  });

  test("answers 502 when the model's record is unreadable", async () => {
    replies = [
      JSON.stringify({ data: { kind: "email" }, confidence: [] }),
      "not JSON",
      "not JSON",
      "not JSON",
    ];

    const response = await postJson(
      JSON.stringify({ text: "From: Dana Ortiz, about order 58214." }),
    );

    expect(response.status).toBe(502);
    expect(await listRequests()).toEqual([]);
  });
});
