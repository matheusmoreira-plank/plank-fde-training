import ExcelJS from "exceljs";
import { describe, expect, test } from "vitest";
import { exportWorkbook, salesOrders } from "@/lib/sales-export";
import {
  readSheet,
  saveSheet,
  getSheet,
  sheetBytes,
  SheetError,
} from "@/lib/sheets";

async function book(fill: (sheet: ExcelJS.Worksheet) => void) {
  const workbook = new ExcelJS.Workbook();
  fill(workbook.addWorksheet("Data"));
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

describe("readSheet", () => {
  test("reads the 50,000-row export, typed and reconciled", async () => {
    const orders = salesOrders();
    const bytes = await exportWorkbook(orders);

    const started = performance.now();
    const sheet = await readSheet(bytes);
    const ms = performance.now() - started;

    // About half a second alone, which pnpm formats measures and prints
    // (docs/documents.md). A test shares its machine with the whole suite,
    // on CI too, so it guards only against a reader gone far slower.
    expect(ms).toBeLessThan(10_000);
    expect(sheet.title).toBe("Fieldstone Supply: orders, 2026");
    expect(sheet.rows).toHaveLength(50_000);
    expect(sheet.columns).toEqual([
      { name: "order", header: "Order", type: "VARCHAR" },
      { name: "order_date", header: "Order date", type: "DATE" },
      { name: "region", header: "Region", type: "VARCHAR" },
      { name: "sales_rep", header: "Sales rep", type: "VARCHAR" },
      { name: "product", header: "Product", type: "VARCHAR" },
      { name: "quantity", header: "Quantity", type: "DOUBLE" },
      { name: "unit_price", header: "Unit price", type: "DOUBLE" },
      { name: "revenue", header: "Revenue", type: "DOUBLE" },
    ]);
    expect(sheet.rows[0]).toEqual([
      orders[0].id,
      orders[0].date,
      orders[0].region,
      orders[0].rep,
      orders[0].product,
      orders[0].quantity,
      orders[0].unitPrice,
      orders[0].revenue,
    ]);
    expect(
      sheet.totals.map(({ column, reconciled }) => [column, reconciled]),
    ).toEqual([
      ["quantity", true],
      ["revenue", true],
    ]);
  });

  test("says by how much a totals row doesn't reconcile, and keeps mixed columns as text", async () => {
    const bytes = await book((sheet) => {
      sheet.addRow(["Item", "Amount", "Note", "Unit price", "Paid"]);
      sheet.addRow(["A", 10, "x", 1, true]);
      sheet.addRow(["B", 15.5, 3, 2, false]);
      sheet.addRow([]);
      sheet.addRow(["C", { formula: "B2*2", result: 20 }, null, 3, true]);
      sheet.addRow(["Total", 50, null, null, null]);
    });

    const sheet = await readSheet(bytes);

    expect(sheet.rows).toHaveLength(3);
    expect(sheet.columns.map((column) => column.type)).toEqual([
      "VARCHAR",
      "DOUBLE",
      "VARCHAR",
      "DOUBLE",
      "BOOLEAN",
    ]);
    expect(sheet.rows[1][2]).toBe("3");
    expect(sheet.rows[2][1]).toBe(20);
    expect(sheet.totals).toEqual([
      { column: "amount", stated: 50, sum: 45.5, reconciled: false },
    ]);
  });

  test("keeps a formula's result of 0 or false, and a last row that is an order named Total", async () => {
    const bytes = await book((sheet) => {
      sheet.addRow(["Customer", "Order", "Refund", "Shipped"]);
      sheet.addRow([
        "Acme",
        "SO-1",
        { formula: "1-1", result: 0 },
        { formula: "1=2", result: false },
      ]);
      sheet.addRow(["Total", "SO-2", 5, true]);
    });

    const sheet = await readSheet(bytes);

    expect(sheet.rows).toEqual([
      ["Acme", "SO-1", 0, false],
      ["Total", "SO-2", 5, true],
    ]);
    expect(sheet.totals).toEqual([]);
  });

  test("reads only the populated cells, so a stray value far away costs nothing", async () => {
    const bytes = await book((sheet) => {
      sheet.addRow(["Region", "Revenue"]);
      sheet.addRow(["North", 10]);
      sheet.getCell("XFD900000").value = "a stray note";
    });

    const started = performance.now();
    const sheet = await readSheet(bytes);

    expect(performance.now() - started).toBeLessThan(5_000);
    expect(sheet.rows).toEqual([["North", 10]]);
  });

  test("turns down a sheet with no header in its top rows, and a file that isn't a workbook", async () => {
    const bytes = await book((sheet) => {
      for (let row = 0; row < 12; row++) sheet.addRow([row, row * 2]);
    });

    await expect(readSheet(bytes)).rejects.toThrow(SheetError);
    await expect(readSheet(new Uint8Array([0x50, 0x4b, 3, 4]))).rejects.toThrow(
      "The file isn't a workbook WorkBot can read.",
    );
  });
});

describe("the sheets table", () => {
  test("keeps a sheet's file with its columns and totals", async () => {
    const bytes = await book((sheet) => {
      sheet.addRow(["Region", "Revenue"]);
      sheet.addRow(["North", 10]);
    });
    const saved = await saveSheet({
      name: "orders.xlsx",
      bytes,
      sheet: await readSheet(bytes),
      uploader: "ana",
    });

    expect(await getSheet(saved.id)).toEqual(saved);
    expect(saved).toMatchObject({ rowCount: 1, totals: [], uploader: "ana" });
    expect(saved.columns[1]).toEqual({
      name: "revenue",
      header: "Revenue",
      type: "DOUBLE",
    });
    expect(new Uint8Array((await sheetBytes(saved.id)) ?? [])).toEqual(bytes);
    expect(await getSheet("not-an-id")).toBeUndefined();
  });
});
