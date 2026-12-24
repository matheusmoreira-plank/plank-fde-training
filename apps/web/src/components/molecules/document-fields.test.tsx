import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { DocumentFields } from "@/components/molecules/document-fields";
import type { StoredDocument } from "@/lib/document-model";

const invoice: StoredDocument = {
  id: "5b0d3c1e-2f4a-4c7d-9e8b-1a2b3c4d5e6f",
  requestId: "0b6c3f4e-9f0a-4c56-8b1e-7a2d1c9e5f30",
  type: "invoice",
  name: "invoice-1.pdf",
  data: {
    vendor: "Acme Supplies Co.",
    number: "INV-4471",
    due: null,
    lines: [
      {
        description: "Printer paper",
        quantity: 20,
        unitPrice: 42.5,
        amount: 850,
      },
    ],
    total: 1551.35,
  },
  confidence: {
    vendor: 0.98,
    number: 0.97,
    due: 0.42,
    lines: 0.9,
    total: 0.95,
  },
  review: ["due"],
  createdAt: "2026-12-22T19:30:00.000Z",
};

describe("DocumentFields", () => {
  test("shows each field, with Check on the doubtful ones and the model's confidence", () => {
    const html = renderToStaticMarkup(<DocumentFields document={invoice} />);

    expect(html).toContain("Vendor</dt>");
    expect(html).toContain("<dd");
    expect(html).toContain("Acme Supplies Co.");
    expect(html).toContain("1,551.35");
    // Only the field under the threshold is marked.
    expect(html.match(/>Check</g)).toHaveLength(1);
    expect(html).toMatch(
      /Due<span[^>]*title="WorkBot&#x27;s confidence: 42%"[^>]*>Check<\/span>/,
    );
    expect(html).toContain("Not stated");
  });

  test("gives a doubtful field's confidence to screen readers, and only that field's", () => {
    const html = renderToStaticMarkup(<DocumentFields document={invoice} />);

    expect(html).toMatch(/sr-only[^>]*>[^<]*confidence: 42%/);
    expect(html.match(/sr-only/g)).toHaveLength(1);
  });

  test("shows the fields, and a table's columns, in the schema's order whatever order the record has", () => {
    // Postgres returns a jsonb object's keys in its own order.
    const stored: StoredDocument = {
      ...invoice,
      data: {
        due: null,
        total: 1551.35,
        lines: [
          {
            amount: 850,
            quantity: 20,
            unitPrice: 42.5,
            description: "Printer paper",
          },
        ],
        number: "INV-4471",
        vendor: "Acme Supplies Co.",
      },
    };

    const html = renderToStaticMarkup(<DocumentFields document={stored} />);

    const fields = [...html.matchAll(/<dt[^>]*>([A-Za-z ]+)/g)].map(
      ([, name]) => name,
    );
    expect(fields).toEqual(["Vendor", "Number", "Due", "Lines", "Total"]);
    const columns = [...html.matchAll(/<th[^>]*>([^<]+)<\/th>/g)].map(
      ([, name]) => name,
    );
    expect(columns).toEqual([
      "Description",
      "Quantity",
      "Unit price",
      "Amount",
    ]);
  });

  test("shows a list of records as a table, with the fields' names in words", () => {
    const html = renderToStaticMarkup(<DocumentFields document={invoice} />);

    expect(html).toContain("<table");
    expect(html).toContain(">Unit price</th>");
    expect(html).toMatch(
      /<td[^>]*>Printer paper<\/td><td[^>]*>20<\/td><td[^>]*>42.5<\/td><td[^>]*>850<\/td>/,
    );
  });

  test("shows a list of text as a list, an empty one as None, and an object as its fields", () => {
    const job: StoredDocument = {
      ...invoice,
      type: "job",
      data: {
        requirements: ["Forklift licence", "Conversational Portuguese"],
        responsibilities: [],
        salary: { min: 9.5, max: 11, currency: "EUR", period: "hour" },
      },
      review: [],
    };

    const html = renderToStaticMarkup(<DocumentFields document={job} />);

    expect(html).toContain("<li>Forklift licence</li>");
    expect(html).toContain("None");
    expect(html).toContain("Min: 9.5, Max: 11, Currency: EUR, Period: hour");
    expect(html).not.toContain(">Check<");
  });
});
