import { join } from "node:path";
import { chromium } from "playwright-core";
import { beforeAll, describe, expect, test } from "vitest";
import { chatModel } from "@/lib/chat";
import { schemas } from "@/lib/document-model";
import { classify } from "@/lib/documents";
import { extract, fromPath } from "@/lib/extract";

// The engine on the real API (pnpm test:live) and the small model, Claude
// Haiku 5.5. Chrome, installed on this machine, renders an invoice as a PDF
// and a filled form as an image, so the repository holds no binary files and
// both file paths still run.

const INVOICE = `<!doctype html><html><body style="font:14px Arial;margin:40px">
<h1>Northwind Office Supply Ltd.</h1><p>12 Harbour Road, Dublin</p>
<h2>Invoice NW-2207</h2>
<p>Issue date: 3 December 2026<br>Due date: 2 January 2027<br>Bill to: WorkBot Ltd.</p>
<table border="1" cellpadding="6" style="border-collapse:collapse">
<tr><th>Item</th><th>Qty</th><th>Unit price</th><th>Amount</th></tr>
<tr><td>Ergonomic chair</td><td>3</td><td>€240.00</td><td>€720.00</td></tr>
<tr><td>Desk lamp</td><td>3</td><td>€35.00</td><td>€105.00</td></tr>
</table>
<p>Subtotal: €825.00<br>VAT 23%: €189.75<br><b>Total due: €1,014.75</b></p>
<p>Payment terms: Net 30</p></body></html>`;

const FORM = `<!doctype html><html><body style="font:18px Arial;margin:40px;width:700px">
<h1>Visitor registration</h1><p>Fernsby Supply Co., Porto warehouse</p>
<table cellpadding="8" style="border-collapse:collapse">
<tr><td>Visitor name</td><td style="border-bottom:1px solid #000;font-family:'Comic Sans MS',cursive">Helena Vasquez</td></tr>
<tr><td>Company</td><td style="border-bottom:1px solid #000;font-family:'Comic Sans MS',cursive">Brightline Audits</td></tr>
<tr><td>Date of visit</td><td style="border-bottom:1px solid #000;font-family:'Comic Sans MS',cursive">14/01/2027</td></tr>
<tr><td>Host</td><td style="border-bottom:1px solid #000;font-family:'Comic Sans MS',cursive">Rui Matos</td></tr>
<tr><td>Purpose</td><td style="border-bottom:1px solid #000;font-family:'Comic Sans MS',cursive">Annual stock audit</td></tr>
</table><p>Please issue a visitor badge and safety boots, size 38.</p></body></html>`;

let pdf: Uint8Array;
let png: Uint8Array;

beforeAll(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(INVOICE);
    pdf = new Uint8Array(await page.pdf({ format: "A4" }));
    await page.setViewportSize({ width: 800, height: 600 });
    await page.setContent(FORM);
    png = new Uint8Array(await page.screenshot({ fullPage: true }));
  } finally {
    await browser.close();
  }
}, 60_000);

describe("extract, live", () => {
  test("reads an invoice from a PDF", async () => {
    const source = {
      kind: "file" as const,
      data: pdf,
      mediaType: "application/pdf" as const,
    };
    const model = chatModel({ size: "small" });

    expect(await classify(source, model)).toBe("invoice");
    const { data, confidence, review } = await extract(
      source,
      schemas.invoice,
      model,
    );
    console.info(data, confidence, review);

    expect(data.vendor).toMatch(/Northwind Office Supply/);
    expect(data.number).toBe("NW-2207");
    expect(data.due).toBe("2027-01-02");
    expect(data.currency).toBe("EUR");
    expect(data.total).toBeCloseTo(1014.75, 2);
  });

  test("reads a filled form from an image", async () => {
    const source = {
      kind: "file" as const,
      data: png,
      mediaType: "image/png" as const,
    };
    const model = chatModel({ size: "small" });

    expect(await classify(source, model)).toBe("letter");
    const { data } = await extract(source, schemas.letter, model);
    console.info(data);

    expect(
      data.fields.some(
        (field) =>
          /visitor/i.test(field.name) && /Helena Vasquez/.test(field.value),
      ),
    ).toBe(true);
  });

  test("reads the damaged-delivery email as a complaint with high urgency", async () => {
    const source = await fromPath(
      join(import.meta.dirname, "../../content/eval/documents/email-1.txt"),
    );
    const { data } = await extract(
      source,
      schemas.email,
      chatModel({ size: "small" }),
    );
    console.info(data);

    expect(data.intent).toBe("complaint");
    expect(data.urgency).toBe("high");
  });
});
