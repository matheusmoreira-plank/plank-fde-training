import { chromium } from "playwright-core";
import { modelFor } from "../src/lib/routing";
import {
  labeledDocuments,
  render,
  scoreDocument,
} from "../src/lib/eval-documents";

// `pnpm extract:eval`: measures the extraction engine on the 18 labeled
// documents in content/eval/documents, on the extract task's model, with the
// loading and scoring in src/lib/eval-documents.ts. It prints a Markdown row
// per document, then the kinds and the fields right in all.

function short(value: unknown): string {
  const text = JSON.stringify(value) ?? "nothing";
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
}

async function main(): Promise<void> {
  const documents = await labeledDocuments();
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
    for (const document of documents) {
      const { source, readAs } = await render(document, async () => page);
      const { classified, scored, wrong } = await scoreDocument(
        document,
        source,
        model,
      );
      if (classified === document.kind) kindsRight += 1;
      fieldsScored += scored;
      fieldsRight += scored - wrong.length;
      const wrongs = wrong.map(({ field, got }) => `${field}: ${short(got)}`);
      console.log(
        `| ${document.file} | ${readAs} | ${document.kind} | ${classified === document.kind ? classified : `**${classified}**`} | ${scored - wrong.length} of ${scored} | ${wrongs.join("; ").replace(/\|/g, "\\|")} |`,
      );
    }
  } finally {
    await browser.close();
  }
  console.log(
    `\nKinds right: ${kindsRight} of ${documents.length}. Fields right: ${fieldsRight} of ${fieldsScored} (${Math.round((fieldsRight / fieldsScored) * 100)}%).`,
  );
}

// tsx runs this file as CommonJS, which has no top-level await.
main().catch((error: unknown) => {
  console.error(
    `Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
