import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import type { Email, Invoice, JobPosting, Letter } from "@/lib/document-model";
import { listDocuments } from "@/lib/document-store";
import { documentName, ingest, InvoiceHeld, toRequest } from "@/lib/documents";
import { listRequests } from "@/lib/requests";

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
  subtotal: 1449.86,
  tax: 101.49,
  total: 1551.35,
  terms: "Net 30",
  paid: false,
};

const email: Email = {
  from: "Dana Ortiz <dana.ortiz@lisbonclinic.example>",
  to: ["support@workbot.example"],
  subject: "Order 58214 arrived damaged, need replacements by Wednesday",
  intent: "complaint",
  actions: ["Send 2 replacement monitors"],
  urgency: "high",
};

const letter: Letter = {
  from: "Copperline Paper Co.",
  to: "WorkBot Ltd.",
  date: "2026-12-01",
  subject: "Price change from 1 February 2027",
  summary: "Copier paper prices go up 6% from 1 February 2027.",
  fields: [{ name: "Contract", value: "CP-7781" }],
  requested: ["Confirm 2027 order volumes", "Sign the contract renewal"],
};

const job: JobPosting = {
  title: "Warehouse Associate",
  company: "Fernsby Supply Co.",
  location: "Porto",
  salary: { min: 9.5, max: 11, currency: "EUR", period: "hour" },
  requirements: [],
  responsibilities: [],
  workplace: "onsite",
};

beforeEach(async () => {
  await query("delete from requests");
});

describe("documentName", () => {
  test("turns control characters and DEL into spaces", () => {
    expect(documentName("a\u0000b\tc.pdf")).toBe("a b c.pdf");
    expect(documentName("a\u007fb\u001fc")).toBe("a b c");
  });

  test("keeps the fallback and the cap", () => {
    expect(documentName("\u0000\t")).toBe("Document");
    expect(documentName("x".repeat(300))).toHaveLength(200);
  });
});

describe("toRequest", () => {
  test("files an invoice for finance, to pay", () => {
    expect(toRequest({ type: "invoice", data: invoice })).toEqual({
      title: "Pay Acme Supplies Co. invoice INV-4471, USD 1,551.35",
      details:
        "Invoice INV-4471 from Acme Supplies Co., for USD 1,551.35.\nDue 2026-12-31.\nTerms: Net 30.",
      team: "finance",
      priority: "normal",
    });
    // A paid receipt is to record, not to pay.
    expect(
      toRequest({
        type: "invoice",
        data: {
          ...invoice,
          number: "R-30552",
          total: 597.72,
          due: null,
          terms: null,
          paid: true,
        },
      }).title,
    ).toBe("Record Acme Supplies Co. receipt R-30552, USD 597.72");
    // Terms that only mention payment are still to pay.
    for (const terms of ["To be paid within 30 days", "50% paid", "Not paid"]) {
      expect(
        toRequest({ type: "invoice", data: { ...invoice, terms } }).title,
      ).toBe("Pay Acme Supplies Co. invoice INV-4471, USD 1,551.35");
    }
  });

  test("files an email by its intent, with its urgency as the priority", () => {
    expect(toRequest({ type: "email", data: email })).toEqual({
      title: "Order 58214 arrived damaged, need replacements by Wednesday",
      details:
        "An email from Dana Ortiz <dana.ortiz@lisbonclinic.example>, read as a complaint.\nIt asks to: Send 2 replacement monitors.",
      team: "support",
      priority: "high",
    });
    expect(
      toRequest({
        type: "email",
        data: { ...email, intent: "question", urgency: "low" },
      }),
    ).toMatchObject({ team: "support", priority: "low" });
    expect(
      toRequest({
        type: "email",
        data: { ...email, intent: "request", urgency: "medium" },
      }),
    ).toMatchObject({ team: "operations", priority: "normal" });
  });

  test("files a letter or a job posting for operations", () => {
    expect(toRequest({ type: "letter", data: letter })).toEqual({
      title: "Price change from 1 February 2027, from Copperline Paper Co.",
      details:
        "Copier paper prices go up 6% from 1 February 2027.\nIt asks for: Confirm 2027 order volumes; Sign the contract renewal.",
      team: "operations",
      priority: "normal",
    });
    expect(toRequest({ type: "job", data: job })).toMatchObject({
      title: "Job posting: Warehouse Associate at Fernsby Supply Co.",
      team: "operations",
    });
  });

  test("keeps a title within 120 characters", () => {
    const { title } = toRequest({
      type: "email",
      data: { ...email, subject: "Damaged ".repeat(30) },
    });

    expect(title.length).toBeLessThanOrEqual(120);
    expect(title.endsWith("…")).toBe(true);
  });
});

describe("ingest", () => {
  test("names the kind, reads the record, files the request and keeps the record on it", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        reply({
          data: { kind: "invoice" },
          confidence: [{ field: "kind", score: 0.99 }],
        }),
        reply({
          data: invoice,
          confidence: Object.keys(invoice).map((field) => ({
            field,
            score: field === "due" ? 0.5 : 0.95,
          })),
        }),
      ],
    });

    const { request, document } = await ingest(
      { kind: "text", text: "Acme Supplies Co. Invoice INV-4471…" },
      "invoice-1.pdf",
      model,
    );

    expect(request).toMatchObject({
      title: "Pay Acme Supplies Co. invoice INV-4471, USD 1,551.35",
      team: "finance",
      priority: "normal",
      status: "open",
    });
    expect(request.details).toMatch(/\n\nRead from invoice-1\.pdf\.$/);
    expect(document).toMatchObject({
      requestId: request.id,
      type: "invoice",
      name: "invoice-1.pdf",
      data: invoice,
      review: ["due"],
    });
    expect(document.confidence.due).toBe(0.5);
    expect((await listRequests()).map((filed) => filed.id)).toEqual([
      request.id,
    ]);
    expect(await listDocuments(request.id)).toEqual([document]);
    expect(model.doGenerateCalls).toHaveLength(2);
  });

  test("files no invoice the rules flag, and says why", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        reply({
          data: { kind: "invoice" },
          confidence: [{ field: "kind", score: 0.99 }],
        }),
        reply({
          data: { ...invoice, total: 6200 },
          confidence: Object.keys(invoice).map((field) => ({
            field,
            score: 0.95,
          })),
        }),
      ],
    });

    const held = await ingest(
      { kind: "text", text: "Acme Supplies Co. Invoice INV-4471…" },
      "invoice-1.pdf",
      model,
    ).catch((error: unknown) => error);

    expect(held).toBeInstanceOf(InvoiceHeld);
    expect(held).toMatchObject({
      message:
        "Its total is flagged for Finance: over $5,000, which the finance lead approves. A reviewer checks it before it is filed.",
      flags: [expect.objectContaining({ rule: "invoice-over-5000" })],
      // The reading that raised it, for the reviewer.
      reading: {
        type: "invoice",
        data: { ...invoice, total: 6200 },
        review: [],
      },
    });
    expect(await listRequests()).toEqual([]);
  });
});
