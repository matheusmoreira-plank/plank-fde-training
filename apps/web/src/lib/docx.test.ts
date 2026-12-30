import { strToU8, zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import { docxFrom, docxText, NotAWordDocument } from "@/lib/docx";

describe("docxText", () => {
  test("reads a paragraph back with its tracked changes in place", () => {
    const paragraph =
      "This Agreement is governed by the laws of the State of [-Delaware-][+California+], with [-30-][+60+] days' notice.";

    expect(docxText(docxFrom([paragraph], "Ana Ribeiro"))).toBe(paragraph);
  });

  test("writes paragraphs as lines and a table's cells apart with a bar", () => {
    const bytes = docxFrom([
      "Subscription Agreement",
      [
        ["Party", "Role"],
        ["Fernsby & Co. <Lisbon>", "Customer"],
      ],
      "Signed by both parties.",
    ]);

    expect(docxText(bytes)).toBe(
      [
        "Subscription Agreement",
        "Party | Role",
        "Fernsby & Co. <Lisbon> | Customer",
        "Signed by both parties.",
      ].join("\n"),
    );
  });

  test("keeps a run's tab and skips a paragraph's tab stops and empty changes", () => {
    const xml = `<?xml version="1.0"?><w:document xmlns:w="w"><w:body><w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs><w:rPr><w:ins w:id="1"/></w:rPr></w:pPr><w:r><w:t>Term</w:t></w:r><w:r><w:tab/><w:t xml:space="preserve">12 months &amp; more</w:t></w:r><w:ins w:id="2"></w:ins></w:p></w:body></w:document>`;
    const bytes = zipSync({ "word/document.xml": strToU8(xml) });

    expect(docxText(bytes)).toBe("Term\t12 months & more");
  });

  test("turns down a document part that isn't Word's, and one with no text", () => {
    expect(() =>
      docxText(zipSync({ "word/document.xml": strToU8("not xml at all") })),
    ).toThrow(NotAWordDocument);
    expect(() => docxText(docxFrom([""]))).toThrow(
      "The Word document has no text.",
    );
  });

  test("turns down a zip with no document part, and bytes that aren't a zip", () => {
    expect(() =>
      docxText(zipSync({ "xl/workbook.xml": strToU8("<workbook/>") })),
    ).toThrow(NotAWordDocument);
    expect(() => docxText(strToU8("PK\u0003\u0004 broken"))).toThrow(
      NotAWordDocument,
    );
  });
});
