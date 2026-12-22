import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { RequestDocuments } from "@/components/organisms/request-documents";
import type { StoredDocument } from "@/lib/document-model";

test("lists each document with its kind, when it was read and how many fields to check", () => {
  const document: StoredDocument = {
    id: "5b0d3c1e-2f4a-4c7d-9e8b-1a2b3c4d5e6f",
    requestId: "0b6c3f4e-9f0a-4c56-8b1e-7a2d1c9e5f30",
    type: "invoice",
    name: "invoice-1.pdf",
    data: { vendor: "Acme Supplies Co.", due: null },
    confidence: { vendor: 0.98, due: 0.42 },
    review: ["due"],
    createdAt: "2026-12-22T19:30:00.000Z",
  };

  const html = renderToStaticMarkup(
    <RequestDocuments documents={[document]} />,
  );

  expect(html).toContain(">Documents</h2>");
  expect(html).toContain("Invoice: invoice-1.pdf</h3>");
  expect(html).toContain("22 Dec 2026, 19:30");
  expect(html).toContain("1 field to check");
  expect(html).toContain("Acme Supplies Co.");
});
