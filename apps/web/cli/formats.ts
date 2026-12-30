import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { LanguageModel } from "ai";
import type { Page } from "playwright-core";
import { openBrowser } from "../src/lib/browser";
import { asOperator } from "../src/lib/acting";
import { Contract, Invoice, type Path } from "../src/lib/document-model";
import { docxFrom } from "../src/lib/docx";
import { DOCUMENTS, labeledDocuments } from "../src/lib/eval-documents";
import { extract, route, type Source } from "../src/lib/extract";
import {
  answerRight,
  labeledContracts,
  salesQuestions,
  scoreContract,
} from "../src/lib/formats";
import { costOf, type Usage } from "../src/lib/providers";
import { aiModel, modelFor, modelOf } from "../src/lib/routing";
import { same } from "../src/lib/same";
import { exportWorkbook, salesOrders } from "../src/lib/sales-export";
import { ask } from "../src/lib/sheet-questions";
import { readSheet } from "../src/lib/sheets";

// `pnpm formats [--only invoices|contracts|sheet] [--save <dir>]`: measures
// each format's path to the model (Day 31), in 3 sets. The 10 invoices of
// the extraction set, printed by Chrome once with a text layer and once as
// a grey, slightly crooked scan: the text PDF read as its text and again as
// the file, and the scan as the file, each as the router chose it. The 10
// contracts of content/eval/contracts.json, built as Word files with their
// tracked changes. And 5 questions about the seeded 50,000-row export, on
// the small and the large model. Each extraction runs on the extract task's
// first model alone, each record is scored field by field with same, as the
// extraction eval is, and each answer against what plain code finds. The
// cost is each call's tokens at the provider list's price, as the traces
// price them. --save writes the files it built, to upload by hand.

asOperator();

const flags = process.argv.slice(2);
const flag = (name: string) => {
  const at = flags.indexOf(name);
  return at >= 0 ? flags[at + 1] : undefined;
};
const only = flag("--only");
const save = flag("--save");

const money = (dollars: number) => `$${dollars.toFixed(4)}`;
const short = (value: unknown) => {
  const text = JSON.stringify(value) ?? "nothing";
  return text.length > 50 ? `${text.slice(0, 47)}…` : text;
};

async function keep(name: string, bytes: Uint8Array) {
  if (!save) return;
  await mkdir(save, { recursive: true });
  await writeFile(path.join(save, name), bytes);
}

type Run = {
  path: Path;
  record: Record<string, unknown>;
  usage: Usage;
  dollars: number;
};

async function read(
  source: Source,
  model: LanguageModel,
  file: boolean,
  schema: typeof Invoice | typeof Contract,
): Promise<Run> {
  const routed = await route(source, { file });
  const { data, usage } = await extract(routed.source, schema, model);
  const id = typeof model === "string" ? model : model.modelId;
  return {
    path: routed.path,
    record: data as Record<string, unknown>,
    usage,
    dollars: costOf(id, usage),
  };
}

// A grey, slightly crooked photograph of the page, printed to a PDF with no
// text layer.
async function scanOf(page: Page, html: string): Promise<Uint8Array> {
  await page.setContent(html);
  const shot = await page.screenshot({
    fullPage: true,
    type: "jpeg",
    quality: 70,
  });
  await page.setContent(
    `<body style="margin:0;background:#d9d9d6"><img src="data:image/jpeg;base64,${Buffer.from(shot).toString("base64")}" style="width:100%;filter:grayscale(1) contrast(0.85) brightness(0.97) blur(0.3px);transform:rotate(0.8deg)"></body>`,
  );
  return new Uint8Array(await page.pdf({ format: "A4" }));
}

type Tally = {
  right: number;
  scored: number;
  dollars: number;
  input: number;
  output: number;
  docs: number;
};
const tally = (): Tally => ({
  right: 0,
  scored: 0,
  dollars: 0,
  input: 0,
  output: 0,
  docs: 0,
});

function add(into: Tally, run: Run, right: number, scored: number) {
  into.right += right;
  into.scored += scored;
  into.dollars += run.dollars;
  into.input += run.usage.inputTokens;
  into.output += run.usage.outputTokens;
  into.docs += 1;
}

function row(set: string, way: string, t: Tally, routed: string) {
  const per = (n: number) =>
    Math.round(n / Math.max(1, t.docs)).toLocaleString("en-US");
  console.log(
    `| ${set} | ${way} | ${t.docs} | ${t.right} of ${t.scored} (${Math.round((t.right / Math.max(1, t.scored)) * 100)}%) | ${routed} | ${per(t.input)} | ${per(t.output)} | ${money(t.dollars / Math.max(1, t.docs))} |`,
  );
}

async function invoices(model: LanguageModel) {
  const documents = (await labeledDocuments())
    .filter((document) => document.kind === "invoice")
    .slice(0, 10);
  const { browser } = await openBrowser();
  const asText = tally();
  const asFile = tally();
  const scans = tally();
  let routedRight = 0;
  const disagreements: string[] = [];
  const wrongs: string[] = [];
  try {
    const page = await browser.newPage({
      viewport: { width: 800, height: 1000 },
    });
    for (const document of documents) {
      const html = await readFile(path.join(DOCUMENTS, document.file), "utf8");
      await page.setContent(html);
      const typed = new Uint8Array(await page.pdf({ format: "A4" }));
      const scan = await scanOf(page, html);
      const base = document.file.replace(/\.html$/, "");
      await keep(`${base}.pdf`, typed);
      await keep(`${base}-scan.pdf`, scan);
      const pdf = (data: Uint8Array): Source => ({
        kind: "file",
        data,
        mediaType: "application/pdf",
      });
      const [text, file, scanned] = await Promise.all([
        read(pdf(typed), model, false, Invoice),
        read(pdf(typed), model, true, Invoice),
        read(pdf(scan), model, false, Invoice),
      ]);
      if (text.path === "text") routedRight += 1;
      if (scanned.path === "file") routedRight += 1;
      for (const [run, into, label] of [
        [text, asText, "text"],
        [file, asFile, "file"],
        [scanned, scans, "scan"],
      ] as const) {
        const wrong = Object.entries(document.fields).filter(
          ([field, value]) => !same(value, run.record[field]),
        );
        const scored = Object.keys(document.fields).length;
        add(into, run, scored - wrong.length, scored);
        for (const [field] of wrong) {
          wrongs.push(
            `${base} as ${label}: ${field} ${short(run.record[field])}, expected ${short(document.fields[field])}`,
          );
        }
      }
      for (const field of Object.keys(Invoice.shape)) {
        if (field === "lines") continue;
        if (
          JSON.stringify(text.record[field]) !==
          JSON.stringify(file.record[field])
        ) {
          disagreements.push(
            `${base} ${field}: text ${short(text.record[field])}, file ${short(file.record[field])}`,
          );
        }
      }
      process.stderr.write(".");
    }
  } finally {
    await browser.close();
  }
  process.stderr.write("\n");
  row(
    "Invoices, text PDF",
    "as its text",
    asText,
    `${routedRight} of ${documents.length * 2} files`,
  );
  row("Invoices, text PDF", "as the file", asFile, "forced");
  row("Invoices, scan", "as the file", scans, "");
  return { disagreements, wrongs };
}

async function contracts(model: LanguageModel) {
  const set = await labeledContracts();
  const all = tally();
  const wrongs: string[] = [];
  let routedRight = 0;
  for (const contract of set) {
    const bytes = docxFrom(contract.blocks, "Ana Ribeiro");
    await keep(`${contract.id}.docx`, bytes);
    const run = await read(
      {
        kind: "file",
        data: bytes,
        mediaType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      },
      model,
      false,
      Contract,
    );
    if (run.path === "text") routedRight += 1;
    const { scored, wrong } = scoreContract(
      contract.expected,
      run.record as Contract,
    );
    add(all, run, scored - wrong.length, scored);
    wrongs.push(...wrong.map((item) => `${contract.id}: ${item}`));
    process.stderr.write(".");
  }
  process.stderr.write("\n");
  row(
    "Contracts, Word",
    "as its text, changes marked",
    all,
    `${routedRight} of ${set.length}`,
  );
  return { wrongs };
}

async function sheet() {
  const orders = salesOrders();
  const bytes = await exportWorkbook(orders);
  await keep("orders-2026.xlsx", bytes);
  const started = performance.now();
  const read = await readSheet(bytes);
  const ms = Math.round(performance.now() - started);
  console.log(
    `\nThe export: ${read.rows.length.toLocaleString("en-US")} rows read in ${ms} ms; totals ${read.totals.map((total) => `${total.column} ${total.reconciled ? "reconciled" : "off"}`).join(", ")}.\n`,
  );
  const questions = salesQuestions(orders);
  console.log("| Model | Right | Queries | $ per question | Answers |");
  console.log("| --- | --- | --- | --- | --- |");
  const lines: string[] = [];
  for (const size of ["small", "large"] as const) {
    const { provider, id } = modelOf(`anthropic/${size}`);
    const model = aiModel(provider, id);
    let right = 0;
    let queries = 0;
    let dollars = 0;
    const marks: string[] = [];
    for (const question of questions) {
      const answer = await ask(read, question.question, model);
      const ok = answerRight(question, answer.answer);
      if (ok) right += 1;
      queries += answer.queries.length;
      dollars += answer.dollars;
      marks.push(ok ? "right" : "wrong");
      lines.push(
        `${id}, ${question.question} Expected ${question.name ? `${question.name}, ` : ""}${question.figure.toLocaleString("en-US", { maximumFractionDigits: 2 })}. Answer: ${answer.answer.replace(/\s+/g, " ")} (${answer.queries.length} queries${answer.queries.some((query) => query.error) ? ", one refused or failed" : ""})`,
      );
      process.stderr.write(".");
    }
    process.stderr.write("\n");
    console.log(
      `| ${id} | ${right} of ${questions.length} | ${queries} | ${money(dollars / questions.length)} | ${marks.join(", ")} |`,
    );
  }
  console.log(`\n${lines.map((line) => `- ${line}`).join("\n")}`);
}

async function main() {
  const model = modelFor("extract", { fallback: false });
  const notes: string[] = [];
  if (!only || only !== "sheet") {
    console.log(
      "| Set | Path | Documents | Fields right | Routed right | Input tokens per document | Output tokens per document | $ per document |",
    );
    console.log("| --- | --- | --- | --- | --- | --- | --- | --- |");
  }
  if (!only || only === "invoices") {
    const { disagreements, wrongs } = await invoices(model);
    notes.push(
      `Where the text and the file disagree: ${disagreements.length === 0 ? "nowhere" : `\n${disagreements.map((line) => `- ${line}`).join("\n")}`}`,
      `Invoice fields wrong: ${wrongs.length === 0 ? "none" : `\n${wrongs.map((line) => `- ${line}`).join("\n")}`}`,
    );
  }
  if (!only || only === "contracts") {
    const { wrongs } = await contracts(model);
    notes.push(
      `Contract items wrong: ${wrongs.length === 0 ? "none" : `\n${wrongs.map((line) => `- ${line}`).join("\n")}`}`,
    );
  }
  if (notes.length > 0) console.log(`\n${notes.join("\n\n")}`);
  if (!only || only === "sheet") await sheet();
}

// tsx runs this file as CommonJS, which has no top-level await.
main().catch((error: unknown) => {
  console.error(
    `Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
