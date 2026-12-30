import ExcelJS from "exceljs";
import { strToU8, zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import { docxFrom } from "@/lib/docx";
import { DOCX, documentTypeOf, formatOf, XLSX, zipParts } from "@/lib/files";
import { pdfOf } from "@/lib/fixtures/pdf";

async function workbook(): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Orders").addRow(["Order", "Total"]);
  return new Uint8Array(await book.xlsx.writeBuffer());
}

describe("formatOf", () => {
  test("reads a PDF, the images and Office files by their bytes", async () => {
    expect(formatOf(pdfOf([["Invoice INV-1"]]))).toBe("application/pdf");
    expect(
      formatOf(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      ),
    ).toBe("image/png");
    expect(formatOf(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(
      "image/jpeg",
    );
    expect(formatOf(strToU8("RIFF\u0000\u0000\u0000\u0000WEBPVP8 "))).toBe(
      "image/webp",
    );
    expect(formatOf(docxFrom(["A contract."]))).toBe(DOCX);
    expect(formatOf(await workbook())).toBe(XLSX);
  });

  test("names no format for text, a broken zip or a zip of other parts", () => {
    expect(formatOf(strToU8("Just a note, renamed .docx"))).toBeUndefined();
    const broken = strToU8("PK\u0003\u0004 this is not an archive");
    expect(zipParts(broken)).toBeUndefined();
    expect(formatOf(broken)).toBeUndefined();
    expect(formatOf(zipSync({ "notes.txt": strToU8("hi") }))).toBeUndefined();
  });
});

describe("documentTypeOf", () => {
  test("takes a document by its bytes, whatever its name", () => {
    expect(documentTypeOf(pdfOf([["Invoice"]]), "invoice.png")).toEqual({
      type: "application/pdf",
    });
  });

  test("turns down a workbook toward /admin/sheets, and text with the formats", async () => {
    expect(documentTypeOf(await workbook(), "orders.xlsx")).toEqual({
      error: expect.stringContaining("/admin/sheets"),
    });
    expect(documentTypeOf(strToU8("hello"), "contract.docx")).toEqual({
      error:
        "contract.docx isn't a format WorkBot reads: PDF, PNG, JPEG, WebP or Word (.docx).",
    });
  });
});
