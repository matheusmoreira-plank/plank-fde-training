import { describe, expect, test } from "vitest";
import {
  correctionName,
  readCorrections,
  reviewFields,
} from "@/lib/corrections";
import type { Invoice } from "@/lib/document-model";

const invoice: Invoice = {
  vendor: "Acme Supplies Co.",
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
        input: "fixed",
        value: JSON.stringify(invoice.lines),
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
