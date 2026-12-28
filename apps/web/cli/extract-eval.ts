import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { z } from "zod";
import { modelFor } from "../src/lib/routing";
import { DOCUMENT_KINDS, schemas } from "../src/lib/document-model";
import { classify } from "../src/lib/documents";
import { extract, fromPath, type Source } from "../src/lib/extract";
import { same } from "../src/lib/same";

// `pnpm extract:eval`: measures the extraction engine on the 18 labeled
// documents in content/eval/documents, on the provider's small model. Each
// document is classified, then extracted with its expected kind's schema,
// and scored field by field against expected.json with same
// (src/lib/same.ts). It prints a Markdown row per document, then the kinds
// and the fields right in all.
//
// The sources are HTML and text, so the repository holds no binary files,
// and the Chrome on this machine renders them at run time: an invoice as a
// PDF and a letter or form as an image. Job postings and emails are read as
// text, so every kind of input is measured.

const FOLDER = join(import.meta.dirname, "../content/eval/documents");

const Expected = z.record(
  z.string(),
  z.object({
    kind: z.enum(DOCUMENT_KINDS),
    fields: z.record(z.string(), z.unknown()),
  }),
);

function short(value: unknown): string {
  const text = JSON.stringify(value) ?? "nothing";
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
}

async function main(): Promise<void> {
  const expected = Expected.parse(
    JSON.parse(await readFile(join(FOLDER, "expected.json"), "utf8")),
  );
  // The extract task's first model alone, with no fallback, so the scores
  // are always that model's.
  const model = modelFor("extract", { fallback: false });
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  let kindsRight = 0;
  let fieldsRight = 0;
  let fieldsScored = 0;
  try {
    const page = await browser.newPage({
      viewport: { width: 800, height: 600 },
    });
    console.log(
      "| Document | Read as | Kind | Classified | Fields right | Wrong |",
    );
    console.log("| --- | --- | --- | --- | --- | --- |");
    for (const [file, want] of Object.entries(expected)) {
      const path = join(FOLDER, file);
      let source: Source;
      let readAs: string;
      if (want.kind === "invoice" || want.kind === "letter") {
        await page.setContent(await readFile(path, "utf8"));
        source =
          want.kind === "invoice"
            ? {
                kind: "file",
                data: new Uint8Array(await page.pdf({ format: "A4" })),
                mediaType: "application/pdf",
              }
            : {
                kind: "file",
                data: new Uint8Array(await page.screenshot({ fullPage: true })),
                mediaType: "image/png",
              };
        readAs = want.kind === "invoice" ? "PDF" : "image";
      } else {
        source = await fromPath(path);
        readAs = file.endsWith(".html") ? "page text" : "text";
      }

      const kind = await classify(source, model);
      if (kind === want.kind) kindsRight += 1;
      const { data } = await extract(source, schemas[want.kind], model);
      const record = data as Record<string, unknown>;
      const wrong = Object.entries(want.fields)
        .filter(([field, value]) => !same(value, record[field]))
        .map(([field]) => `${field}: ${short(record[field])}`);
      const scored = Object.keys(want.fields).length;
      fieldsScored += scored;
      fieldsRight += scored - wrong.length;
      console.log(
        `| ${file} | ${readAs} | ${want.kind} | ${kind === want.kind ? kind : `**${kind}**`} | ${scored - wrong.length} of ${scored} | ${wrong.join("; ").replace(/\|/g, "\\|")} |`,
      );
    }
  } finally {
    await browser.close();
  }
  const documents = Object.keys(expected).length;
  console.log(
    `\nKinds right: ${kindsRight} of ${documents}. Fields right: ${fieldsRight} of ${fieldsScored} (${Math.round((fieldsRight / fieldsScored) * 100)}%).`,
  );
}

// tsx runs this file as CommonJS, which has no top-level await.
main().catch((error: unknown) => {
  console.error(
    `Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
