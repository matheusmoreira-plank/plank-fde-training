import { InngestTestEngine, mockCtx } from "@inngest/test";
import type { LanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import type { Context } from "inngest";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { documentApproval, markFailed } from "@/inngest/document-approval";
import { documentReviewed } from "@/inngest/events";
import { query } from "@/lib/db";
import type { Invoice } from "@/lib/document-model";
import { listDocuments } from "@/lib/document-store";
import { documentRequest } from "@/lib/documents";
import {
  fileRequest,
  getItem,
  receive,
  recordDecision,
  updateItem,
} from "@/lib/inbox";
import { listNotifications } from "@/lib/notify";
import { listRequests } from "@/lib/requests";

// The workflow on @inngest/test's engine, against the in-memory database.
// The first 3 tests mock the model's steps by id, classify and extract, and
// run the rest for real. Mocked steps can hide a bug in a step itself, so the
// fourth runs the real classify and extract on a scripted model.

const scripted: { model?: LanguageModel } = {};
vi.mock("@/lib/routing", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/routing")>()),
  modelFor: () => {
    if (!scripted.model) throw new Error("No scripted model for this test.");
    return scripted.model;
  },
}));

type GenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

function reply(value: object): GenerateResult {
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
    finishReason: { unified: "stop", raw: undefined },
    usage: {
      inputTokens: {
        total: 100,
        noCache: 100,
        cacheRead: undefined,
        cacheWrite: undefined,
      },
      outputTokens: { total: 20, text: 20, reasoning: undefined },
    },
    warnings: [],
  };
}

const invoice: Invoice = {
  vendor: "Acme Supplies Co.",
  vendorEmail: null,
  vendorPhone: null,
  number: "INV-4471",
  issued: "2026-12-01",
  due: "2026-12-31",
  currency: "USD",
  lines: [
    {
      description: "Printer paper",
      quantity: 20,
      unitPrice: 42.5,
      amount: 850,
    },
  ],
  subtotal: 850,
  tax: 59.5,
  total: 909.5,
  terms: "Net 30",
  paid: false,
};

function scores(doubtful: string[] = []): Record<string, number> {
  return Object.fromEntries(
    Object.keys(invoice).map((field) => [
      field,
      doubtful.includes(field) ? 0.4 : 0.95,
    ]),
  );
}

// The model's steps, as the engine would replay them, on the invoice with
// any fields given.
function modelSteps(doubtful: string[] = [], fields: Partial<Invoice> = {}) {
  return [
    { id: "classify", handler: () => "invoice" },
    {
      id: "extract",
      handler: () => ({
        data: { ...invoice, ...fields },
        confidence: scores(doubtful),
        review: doubtful,
      }),
    },
  ];
}

const uploader = "0b7c3f7e-5a3b-4f6e-9a51-5d8c2f3b4a10";

// The invoice rule's flag, as the rules raise it.
const FLAG = {
  rule: "invoice-over-5000",
  field: "total",
  for: "finance",
  reason: "over $5,000, which the finance lead approves",
};

// A new engine for each run: one engine carried a run's mocks and state into
// the next, and a test that passed alone failed after another.
function engine() {
  return new InngestTestEngine({ function: documentApproval });
}

async function received() {
  const [item] = await receive(
    [
      {
        name: "invoice-1.pdf",
        mediaType: "application/pdf",
        bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
      },
    ],
    uploader,
  );
  return item;
}

function event(id: string) {
  return [{ name: "document/received", data: { id } }] as [
    { name: string; data: { id: string } },
  ];
}

// A reviewer's answer, from a stub in place of the step tool: in
// @inngest/test 1.0.0, a mocked waitForEvent step fails the engine's event
// validation before its value is awaited. mockCtx keeps the other spies.
function answering(answer: unknown) {
  return (ctx: Context.Any) => {
    const mocked = mockCtx(ctx);
    mocked.step.waitForEvent = vi.fn(async () => answer) as never;
    return mocked;
  };
}

// The first round's answer, from the stub; a later round waits for its own.
function answeringFirst(answer: unknown) {
  return (ctx: Context.Any) => {
    const mocked = mockCtx(ctx);
    const wait = mocked.step.waitForEvent;
    mocked.step.waitForEvent = vi.fn(async (id: string, options: unknown) =>
      id === "review" ? answer : wait(id, options as never),
    ) as never;
    return mocked;
  };
}

async function outbox() {
  return (await listNotifications())
    .map(({ recipient, message, link }) => ({ recipient, message, link }))
    .reverse();
}

beforeEach(async () => {
  scripted.model = undefined;
  await query("delete from inbox");
  await query("delete from notifications");
  await query("delete from requests");
});

describe("the document approval workflow", () => {
  test("files a confident extraction and tells the uploader", async () => {
    const item = await received();

    const { result } = await engine().execute({
      events: event(item.id),
      steps: modelSteps(),
    });

    const [request] = await listRequests();
    expect(result).toEqual({ status: "stored", requestId: request.id });
    expect(request).toMatchObject({
      title: "Pay Acme Supplies Co. invoice INV-4471, USD 909.50",
      team: "finance",
    });
    expect(request.details).toMatch(/Read from invoice-1\.pdf\.$/);
    expect(await getItem(item.id)).toMatchObject({
      status: "stored",
      type: "invoice",
      requestId: request.id,
      review: [],
    });
    const [document] = await listDocuments(request.id);
    expect(document).toMatchObject({ type: "invoice", data: invoice });
    expect(await outbox()).toEqual([
      {
        recipient: `visitor:${uploader}`,
        message: `WorkBot filed invoice-1.pdf as "${request.title}" for Finance.`,
        link: `/requests/${request.id}`,
      },
    ]);
  });

  test("pauses a doubtful one for a reviewer, then files the approved corrections", async () => {
    const item = await received();

    const paused = await engine().executeStep("review", {
      events: event(item.id),
      steps: modelSteps(["total", "due"]),
    });

    expect(paused.ctx.step.waitForEvent).toHaveBeenCalledWith("review", {
      event: documentReviewed,
      match: "data.id",
      timeout: "3d",
    });
    expect(await getItem(item.id)).toMatchObject({
      status: "awaiting_review",
      waitingSince: expect.any(String),
    });
    expect(await listRequests()).toEqual([]);
    expect(await outbox()).toEqual([
      {
        recipient: "reviewers",
        message: "invoice-1.pdf needs a review of 2 fields: Total and Due.",
        link: "/admin/inbox",
      },
    ]);

    // The reviewer approves, correcting the total. The engine replays the
    // same run, with its claim and its request for a review recorded.
    const { result } = await engine().execute({
      events: event(item.id),
      steps: [
        { id: "claim", handler: () => true },
        ...modelSteps(["total", "due"]),
        { id: "ask-for-review", handler: () => undefined },
      ],
      transformCtx: answering({
        name: "document/reviewed",
        data: {
          id: item.id,
          decision: "approve",
          corrections: { total: 1009.5, unknown: "dropped" },
        },
      }),
    });

    const [request] = await listRequests();
    expect(result).toEqual({ status: "stored", requestId: request.id });
    expect(request.title).toBe(
      "Pay Acme Supplies Co. invoice INV-4471, USD 1,009.50",
    );
    const [document] = await listDocuments(request.id);
    expect(document.data).toEqual({ ...invoice, total: 1009.5 });
    // A person checked the doubtful fields, so none is left to check.
    expect(document.review).toEqual([]);
    expect(await getItem(item.id)).toMatchObject({
      status: "stored",
      requestId: request.id,
    });
  });

  test("pauses an invoice the rules flag for a reviewer, though the reader was sure", async () => {
    const item = await received();

    await engine().executeStep("review", {
      events: event(item.id),
      steps: modelSteps([], { total: 6200 }),
    });

    expect(await getItem(item.id)).toMatchObject({
      status: "awaiting_review",
      review: ["total"],
      // The field the rule added, apart from the reader's doubts.
      applied: [
        expect.objectContaining({ field: "review", from: [], to: ["total"] }),
      ],
    });
    expect(await listRequests()).toEqual([]);
    expect(await outbox()).toEqual([
      {
        recipient: "reviewers",
        message:
          "invoice-1.pdf needs a review of 1 field: Total. Total is flagged for Finance: over $5,000, which the finance lead approves.",
        link: "/admin/inbox",
      },
    ]);
  });

  test("says why the rules flag a total the reader doubted already", async () => {
    const item = await received();

    await engine().executeStep("review", {
      events: event(item.id),
      steps: modelSteps(["total"], { total: 6200 }),
    });

    expect((await outbox())[0]?.message).toBe(
      "invoice-1.pdf needs a review of 1 field: Total. Total is flagged for Finance: over $5,000, which the finance lead approves.",
    );
  });

  test("asks a reviewer about a document a path held, whatever its second reading finds", async () => {
    const [item] = await receive(
      [
        {
          name: "invoice-9.pdf",
          mediaType: "application/pdf",
          bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
          held: [FLAG],
        },
      ],
      uploader,
    );
    if (!item) throw new Error("No item");

    // This reading finds a total under $5,000, and another kind.
    await engine().executeStep("review", {
      events: event(item.id),
      steps: [
        { id: "classify", handler: () => "letter" },
        {
          id: "extract",
          handler: () => ({
            data: { from: "Acme", subject: "Invoice" },
            confidence: {},
            review: [],
          }),
        },
      ],
    });

    expect(await getItem(item.id)).toMatchObject({
      status: "awaiting_review",
      review: [],
      held: [FLAG],
    });
    expect(await listRequests()).toEqual([]);
    expect((await outbox())[0]?.message).toBe(
      "invoice-9.pdf needs a review. Total is flagged for Finance: over $5,000, which the finance lead approves.",
    );
  });

  test("takes the reading a path held a document with, read by no model again", async () => {
    const [item] = await receive(
      [
        {
          name: "invoice-9.pdf",
          mediaType: "application/pdf",
          bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
          held: [FLAG],
          read: {
            type: "invoice",
            data: { ...invoice, total: 6200 },
            confidence: scores(),
            review: [],
          },
        },
      ],
      uploader,
    );
    if (!item) throw new Error("No item");
    // A model would answer another kind, if any were asked.
    scripted.model = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("No model reads a held document again.");
      },
    });

    await engine().executeStep("review", { events: event(item.id) });

    expect(await getItem(item.id)).toMatchObject({
      status: "awaiting_review",
      type: "invoice",
      data: { ...invoice, total: 6200 },
      review: ["total"],
    });
    expect(await listRequests()).toEqual([]);
  });

  test("goes on as its recorded rules said, though the rules have changed since", async () => {
    const item = await received();

    // The rules flagged the total when the run asked; a replay after a
    // change to the table takes the recorded answer.
    await engine().executeStep("review", {
      events: event(item.id),
      steps: [
        ...modelSteps(),
        { id: "rules", handler: () => ({ review: ["total"], flags: [FLAG] }) },
      ],
    });

    expect(await getItem(item.id)).toMatchObject({ status: "awaiting_review" });
    expect(await listRequests()).toEqual([]);
  });

  test("asks again when a correction raises a flag the reviewer wasn't shown", async () => {
    const item = await received();
    const approved = (total: number) => ({
      name: "document/reviewed",
      data: { id: item.id, decision: "approve", corrections: { total } },
    });

    // The reader doubts a total of $4,000; the reviewer corrects it to
    // $6,000, past the rule's $5,000.
    const paused = await engine().executeStep("review-2", {
      events: event(item.id),
      steps: modelSteps(["total"], { total: 4000 }),
      transformCtx: answeringFirst(approved(6000)),
    });

    // The second round waits for its own round's answer alone.
    expect(paused.ctx.step.waitForEvent).toHaveBeenCalledWith("review-2", {
      event: documentReviewed,
      timeout: "3d",
      if: `async.data.id == "${item.id}" && async.data.round == 2`,
    });

    // The rules' change of the fields to check is kept as the audit.
    expect((await getItem(item.id))?.applied).toEqual([
      {
        rule: "invoice-over-5000",
        field: "review",
        from: [],
        to: ["total"],
      },
    ]);
    expect(await getItem(item.id)).toMatchObject({
      status: "awaiting_review",
      reviewRound: 2,
      decision: null,
      data: { ...invoice, total: 6000 },
      review: ["total"],
      held: [FLAG],
    });
    expect(await listRequests()).toEqual([]);
    expect((await outbox()).at(-1)?.message).toBe(
      "invoice-1.pdf needs a review of 1 field: Total. Total is flagged for Finance: over $5,000, which the finance lead approves.",
    );

    // Approved again, as shown, it is filed at the corrected total: the
    // engine replays the same run, with its claim recorded.
    const { result } = await engine().execute({
      events: event(item.id),
      steps: [
        { id: "claim", handler: () => true },
        ...modelSteps(["total"], { total: 4000 }),
      ],
      transformCtx: answering(approved(6000)),
    });
    expect(result).toMatchObject({ status: "stored" });
    const [request] = await listRequests();
    expect(request?.title).toBe(
      "Pay Acme Supplies Co. invoice INV-4471, USD 6,000.00",
    );
  });

  test("shows a flag to a run that asked for its review before flags came", async () => {
    const item = await received();
    const approved = {
      name: "document/reviewed",
      data: { id: item.id, decision: "approve", corrections: {} },
    };

    // A run that asked about the due date before the rules came, its step
    // recorded with no word of flags, replays on an invoice of $6,200.
    await engine().executeStep("review-2", {
      events: event(item.id),
      steps: [
        ...modelSteps(["due"], { total: 6200 }),
        { id: "ask-for-review", handler: () => undefined },
      ],
      transformCtx: answeringFirst(approved),
    });

    expect(await getItem(item.id)).toMatchObject({
      status: "awaiting_review",
      reviewRound: 2,
      review: ["total"],
    });
    expect((await outbox()).at(-1)?.message).toBe(
      "invoice-1.pdf needs a review of 1 field: Total. Total is flagged for Finance: over $5,000, which the finance lead approves.",
    );
  });

  test("leaves filed a document a run filed before the rules came", async () => {
    const item = await received();
    // The run filed an invoice of $6,200 before the rules, and replays now
    // with its last steps to come.
    const filed = await fileRequest(
      item.id,
      documentRequest(
        { type: "invoice", data: { ...invoice, total: 6200 } },
        item.name,
      ),
    );
    if (!filed.ok) throw new Error("Not filed");

    const { result } = await engine().execute({
      events: event(item.id),
      steps: [
        { id: "claim", handler: () => true },
        ...modelSteps([], { total: 6200 }),
        {
          id: "file",
          handler: () => ({
            id: filed.request.id,
            title: filed.request.title,
            team: filed.request.team,
          }),
        },
      ],
    });

    expect(result).toMatchObject({ status: "stored" });
    expect(await getItem(item.id)).toMatchObject({ status: "stored" });
    expect(await listRequests()).toHaveLength(1);
    expect(
      (await outbox()).some((note) => note.message.includes("needs a review")),
    ).toBe(false);
  });

  test("keeps the corrections of a review a run filed before the rules came", async () => {
    const item = await received();
    // The reader doubted the total, a reviewer corrected it to $6,200, and
    // the run filed that before the rules; it replays now.
    const filed = await fileRequest(
      item.id,
      documentRequest(
        { type: "invoice", data: { ...invoice, total: 6200 } },
        item.name,
      ),
    );
    if (!filed.ok) throw new Error("Not filed");

    const { result } = await engine().execute({
      events: event(item.id),
      steps: [
        { id: "claim", handler: () => true },
        ...modelSteps(["total"], { total: 900 }),
        { id: "ask-for-review", handler: () => undefined },
        {
          id: "file",
          handler: () => ({
            id: filed.request.id,
            title: filed.request.title,
            team: filed.request.team,
          }),
        },
      ],
      transformCtx: answering({
        name: "document/reviewed",
        data: {
          id: item.id,
          decision: "approve",
          corrections: { total: 6200 },
        },
      }),
    });

    expect(result).toMatchObject({ status: "stored" });
    const [document] = await listDocuments(filed.request.id);
    expect(document?.data).toMatchObject({ total: 6200 });
    expect(await getItem(item.id)).toMatchObject({ reviewRound: 1 });
  });

  test("shows a flag whose reason changed since it was shown", async () => {
    // A path held the invoice with the rule's reason as it was then.
    const [item] = await receive(
      [
        {
          name: "invoice-9.pdf",
          mediaType: "application/pdf",
          bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
          held: [{ ...FLAG, reason: "over $5,000" }],
        },
      ],
      uploader,
    );
    if (!item) throw new Error("No item");

    // The reader reads $6,200: the rule's flag now has another reason,
    // which no one was shown, so the review shows it beside the old one.
    await engine().executeStep("review", {
      events: event(item.id),
      steps: modelSteps([], { total: 6200 }),
    });

    expect(await getItem(item.id)).toMatchObject({
      status: "awaiting_review",
      held: [{ ...FLAG, reason: "over $5,000" }, FLAG],
    });
    expect((await outbox()).at(-1)?.message).toContain(
      "Total is flagged for Finance: over $5,000, which the finance lead approves.",
    );
  });

  test("writes a later round's audit once, though its step runs again", async () => {
    const item = await received();
    const approved = {
      name: "document/reviewed",
      data: { id: item.id, decision: "approve", corrections: { total: 6000 } },
    };
    // The step that wrote the rules' changes ran, and its result was lost,
    // so the engine runs it again: twice over, as each pass replays it.
    for (let pass = 0; pass < 2; pass += 1) {
      await engine().executeStep("review-2", {
        events: event(item.id),
        steps: [
          { id: "claim", handler: () => true },
          ...modelSteps(["total"], { total: 4000 }),
          // The steps before it, as recorded.
          {
            id: "rules",
            handler: () => ({
              review: ["total"],
              flags: [],
              changes: [],
              filed: false,
            }),
          },
          { id: "ask-for-review", handler: () => [] },
        ],
        transformCtx: answeringFirst(approved),
      });
    }

    expect((await getItem(item.id))?.applied).toEqual([
      expect.objectContaining({ field: "review", to: ["total"] }),
    ]);
  });

  test("keeps the audit a path began, though the rule no longer fires", async () => {
    const change = {
      rule: "invoice-over-5000",
      field: "review",
      from: [],
      to: ["total"],
    };
    const [item] = await receive(
      [
        {
          name: "invoice-9.pdf",
          mediaType: "application/pdf",
          bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
          held: [FLAG],
          applied: [change],
          read: {
            type: "invoice",
            data: { ...invoice, total: 6200 },
            confidence: scores(),
            review: [],
          },
        },
      ],
      uploader,
    );
    if (!item) throw new Error("No item");

    // This reading fires the rule again: its change is kept once.
    await engine().executeStep("review", { events: event(item.id) });
    expect((await getItem(item.id))?.applied).toEqual([change]);

    // A reading the rule no longer fires on keeps the path's audit.
    await updateItem(item.id, { data: { ...invoice, total: 900 } });
    await engine().executeStep("review", {
      events: event(item.id),
      steps: [{ id: "claim", handler: () => true }],
    });
    expect((await getItem(item.id))?.applied).toEqual([change]);
  });

  test("keeps no change in the audit for a flag the reviewer was shown", async () => {
    const item = await received();

    // The rules flag $6,200; the reviewer approves it, as shown.
    const { result } = await engine().execute({
      events: event(item.id),
      steps: [
        { id: "claim", handler: () => true },
        ...modelSteps([], { total: 6200 }),
      ],
      transformCtx: answering({
        name: "document/reviewed",
        data: { id: item.id, decision: "approve", corrections: {} },
      }),
    });

    expect(result).toMatchObject({ status: "stored" });
    expect((await getItem(item.id))?.applied).toEqual([
      expect.objectContaining({ field: "review", to: ["total"] }),
    ]);
  });

  test("files nothing when the reviewer rejects it, or no one answers", async () => {
    const rejected = await received();
    const expired = await received();

    const rejection = await engine().execute({
      events: event(rejected.id),
      steps: modelSteps(["total"]),
      transformCtx: answering({
        name: "document/reviewed",
        data: { id: rejected.id, decision: "reject", corrections: {} },
      }),
    });
    const timeout = await engine().execute({
      events: event(expired.id),
      steps: modelSteps(["total"]),
      transformCtx: answering(null),
    });

    expect(rejection.result).toEqual({ status: "rejected" });
    expect(timeout.result).toEqual({ status: "expired" });
    expect(await listRequests()).toEqual([]);
    expect((await getItem(rejected.id))?.status).toBe("rejected");
    expect((await getItem(expired.id))?.status).toBe("expired");
    expect((await outbox()).map(({ message }) => message)).toEqual([
      "invoice-1.pdf needs a review of 1 field: Total.",
      "A reviewer rejected invoice-1.pdf, so WorkBot didn't file it.",
      "invoice-1.pdf needs a review of 1 field: Total.",
      "No one reviewed invoice-1.pdf within 3 days, so WorkBot didn't file it.",
    ]);
  });

  test("ends a run whose document the upload discarded", async () => {
    const { result } = await engine().execute({
      events: event("9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d"),
      steps: modelSteps(),
    });

    expect(result).toEqual({ status: "discarded" });
    expect(await listRequests()).toEqual([]);
  });

  test("stops a second run on a document that has its own", async () => {
    const item = await received();
    await engine().execute({ events: event(item.id), steps: modelSteps() });

    // The same event again, as after the engine's 24 hours of deduplication.
    const { result } = await engine().execute({
      events: event(item.id),
      steps: modelSteps(),
    });

    expect(result).toEqual({ status: "duplicate" });
    const requests = await listRequests();
    expect(requests).toHaveLength(1);
    expect(await listDocuments(requests[0].id)).toHaveLength(1);
    expect((await getItem(item.id))?.status).toBe("stored");
  });

  test("files a decision that came before the run began to wait", async () => {
    const item = await received();
    // The review recorded the answer, but its event reached no wait.
    await updateItem(item.id, { status: "awaiting_review" });
    await recordDecision(item.id, {
      decision: "approve",
      corrections: { total: 1009.5 },
    });

    const { result, ctx } = await engine().execute({
      events: event(item.id),
      steps: [
        ...modelSteps(["total"]),
        { id: "ask-for-review", handler: () => undefined },
      ],
      transformCtx: answering(null),
    });

    const [request] = await listRequests();
    expect(ctx.step.run).toHaveBeenCalledWith("expire", expect.any(Function));
    expect(result).toEqual({ status: "stored", requestId: request.id });
    const [document] = await listDocuments(request.id);
    expect(document.data).toEqual({ ...invoice, total: 1009.5 });
  });

  test("classifies and extracts on the model, and writes what it found to the row", async () => {
    const item = await received();
    // The model answers by the schema it is asked to fill: the kind, then
    // the invoice. @inngest/test runs a step that isn't mocked again on each
    // pass through the function, so the replies can't be a fixed list.
    const model = new MockLanguageModelV4({
      doGenerate: async ({ responseFormat }) =>
        JSON.stringify(responseFormat).includes('"kind"')
          ? reply({
              data: { kind: "invoice" },
              confidence: [{ field: "kind", score: 0.99 }],
            })
          : reply({
              data: invoice,
              confidence: Object.entries(scores(["due"])).map(
                ([field, score]) => ({ field, score }),
              ),
            }),
    });
    scripted.model = model;

    const { result } = await engine().executeStep("extract", {
      events: event(item.id),
    });

    expect(result).toEqual({
      data: invoice,
      confidence: scores(["due"]),
      review: ["due"],
      // Its bytes have no text layer to read, so it went as the file.
      path: "file",
    });
    // Both steps had the model read the file itself, as a PDF.
    const asked = model.doGenerateCalls.map((call) =>
      JSON.stringify(call.responseFormat).includes('"kind"')
        ? "classify"
        : "extract",
    );
    expect(new Set(asked)).toEqual(new Set(["classify", "extract"]));
    for (const call of model.doGenerateCalls) {
      expect(JSON.stringify(call.prompt)).toContain("application/pdf");
    }
    expect(await getItem(item.id)).toMatchObject({
      status: "extracted",
      type: "invoice",
      data: invoice,
      confidence: scores(["due"]),
      review: ["due"],
    });
  });

  test("keeps a long error whole on the row, and short in the notice", async () => {
    const item = await received();
    const error = new Error(`Overloaded. ${"x".repeat(3_000)}`);

    await markFailed(item.id, error);

    expect((await getItem(item.id))?.error).toBe(error.message);
    const [notice] = await outbox();
    expect(notice.message.length).toBeLessThanOrEqual(2_000);
  });

  test("marks a failed run's document and tells the uploader", async () => {
    const item = await received();

    await markFailed(item.id, new Error("The model is overloaded."));

    expect(await getItem(item.id)).toMatchObject({
      status: "failed",
      error: "The model is overloaded.",
    });
    expect(await outbox()).toEqual([
      {
        recipient: `visitor:${uploader}`,
        message:
          "WorkBot couldn't file invoice-1.pdf: The model is overloaded.",
        link: "/admin/inbox",
      },
    ]);
  });
});
