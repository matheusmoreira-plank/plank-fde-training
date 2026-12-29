import { describe, expect, test } from "vitest";
import {
  correctionName,
  readCorrections,
  reviewFields,
} from "@/lib/corrections";
import type { Invoice } from "@/lib/document-model";

const invoice: Invoice = {
  vendor: "Acme Supplies Co.",
  vendorEmail: null,
  vendorPhone: null,
  number: "INV-4471",
  issued: "2026-12-01",
  due: null,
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

function form(values: Record<string, string>) {
  return (name: string) => {
    const field = Object.keys(values).find(
      (key) => correctionName(key) === name,
    );
    return field === undefined ? null : values[field];
  };
}

describe("reviewFields", () => {
  test("shows each doubtful field as an input that fits its schema, in order", () => {
    expect(
      reviewFields("invoice", invoice, ["total", "lines", "due", "paid"]),
    ).toEqual([
      {
        field: "due",
        label: "Due",
        input: "text",
        value: "",
        options: [],
        optional: true,
      },
      {
        field: "lines",
        label: "Lines",
        input: "json",
        value: JSON.stringify(invoice.lines, null, 2),
        options: [],
        optional: false,
      },
      {
        field: "total",
        label: "Total",
        input: "number",
        value: "909.5",
        options: [],
        optional: false,
      },
      {
        field: "paid",
        label: "Paid",
        input: "yes-no",
        value: "false",
        options: [],
        optional: false,
      },
    ]);
  });

  test("writes a stored list in the schema's order", () => {
    // Postgres returns a jsonb object's keys in its own order.
    const [lines] = reviewFields(
      "invoice",
      {
        ...invoice,
        lines: [
          { amount: 850, quantity: 20, unitPrice: 42.5, description: "Paper" },
        ],
      },
      ["lines"],
    );

    expect(Object.keys(JSON.parse(lines.value)[0])).toEqual([
      "description",
      "quantity",
      "unitPrice",
      "amount",
    ]);
  });

  test("offers an enum's options", () => {
    const [urgency] = reviewFields(
      "email",
      {
        from: "a@example.com",
        to: [],
        subject: "",
        intent: "complaint",
        actions: [],
        urgency: "high",
      },
      ["urgency"],
    );

    expect(urgency).toMatchObject({
      input: "choice",
      value: "high",
      options: ["low", "medium", "high"],
    });
  });
});

describe("readCorrections", () => {
  test("reads the changed fields as their schema's values", () => {
    expect(
      readCorrections(
        "invoice",
        invoice,
        ["total", "due", "paid", "tax"],
        form({
          total: "1,009.50",
          due: "2026-12-31",
          paid: "true",
          tax: "59.5",
        }),
      ),
    ).toEqual({
      ok: true,
      corrections: { total: 1009.5, due: "2026-12-31", paid: true },
    });
  });

  test("approves an invoice stored before the vendor's email and phone", () => {
    const { vendorEmail: _email, vendorPhone: _phone, ...stored } = invoice;
    void _email;
    void _phone;

    expect(
      readCorrections(
        "invoice",
        stored,
        ["total"],
        form({ total: "1,009.50" }),
      ),
    ).toEqual({ ok: true, corrections: { total: 1009.5 } });
  });

  test("leaves a field out when its input is missing or unchanged", () => {
    expect(
      readCorrections("invoice", invoice, ["total", "due"], form({})),
    ).toEqual({ ok: true, corrections: {} });
  });

  test("clears an optional field, and ignores fields that weren't doubtful", () => {
    expect(
      readCorrections(
        "invoice",
        invoice,
        ["terms"],
        form({ terms: " ", vendor: "Someone else" }),
      ),
    ).toEqual({ ok: true, corrections: { terms: null } });
  });

  test("reads a list of records written as JSON, whatever its line breaks", () => {
    const lines = [
      {
        description: "Printer paper",
        quantity: 20,
        unitPrice: 42.5,
        amount: 850,
      },
      { description: "Toner", quantity: 1, unitPrice: 59.5, amount: 59.5 },
    ];

    expect(
      readCorrections(
        "invoice",
        invoice,
        ["lines"],
        form({ lines: JSON.stringify(lines, null, 2).replace(/\n/g, "\r\n") }),
      ),
    ).toEqual({ ok: true, corrections: { lines } });
    // The same lines with a browser's CRLF breaks, against a record whose
    // keys came back from Postgres in its own order, are no correction.
    const stored = {
      ...invoice,
      lines: invoice.lines.map(
        ({ amount, quantity, unitPrice, description }) => ({
          amount,
          quantity,
          unitPrice,
          description,
        }),
      ),
    };
    expect(
      readCorrections(
        "invoice",
        stored,
        ["lines"],
        form({
          lines: JSON.stringify(invoice.lines, null, 2).replace(/\n/g, "\r\n"),
        }),
      ),
    ).toEqual({ ok: true, corrections: {} });
  });

  test("turns down JSON that isn't, or that doesn't fit the schema", () => {
    expect(
      readCorrections("invoice", invoice, ["lines"], form({ lines: "[{" })),
    ).toEqual({
      ok: false,
      error: "Lines must be JSON, written as WorkBot showed it.",
    });
    const read = readCorrections(
      "invoice",
      invoice,
      ["lines"],
      form({ lines: '[{"description": "Paper"}]' }),
    );
    expect(read.ok).toBe(false);
    expect(!read.ok && read.error).toMatch(/^Check Lines: /);
  });

  test("keeps text with line breaks as it was, whatever the browser sends", () => {
    const terms = "Net 30.\nLate payments: 1.5% a month.";

    expect(
      readCorrections(
        "invoice",
        { ...invoice, terms },
        ["terms"],
        form({ terms: terms.replace(/\n/g, "\r\n") }),
      ),
    ).toEqual({ ok: true, corrections: {} });
  });

  test("turns down a number that isn't one", () => {
    const read = readCorrections(
      "invoice",
      invoice,
      ["total"],
      form({ total: "about a thousand" }),
    );

    expect(read).toEqual({
      ok: false,
      error: "Total must be a number, such as 1,551.35.",
    });
  });

  test("turns down a yes-no value that isn't true or false", () => {
    for (const value of ["yes", "TRUE", "1"]) {
      expect(
        readCorrections("invoice", invoice, ["paid"], () => value),
      ).toEqual({ ok: false, error: "Paid must be yes or no." });
    }
    expect(readCorrections("invoice", invoice, ["paid"], () => "true")).toEqual(
      { ok: true, corrections: { paid: true } },
    );
  });

  test("turns down a correction that doesn't fit the schema", () => {
    const read = readCorrections(
      "email",
      {
        from: "a@example.com",
        to: [],
        subject: "",
        intent: "complaint",
        actions: [],
        urgency: "high",
      },
      ["urgency"],
      form({ urgency: "whenever" }),
    );

    expect(read.ok).toBe(false);
    expect(!read.ok && read.error).toMatch(/^Check Urgency: /);
  });
});
