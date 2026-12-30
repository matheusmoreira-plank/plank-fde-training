import { resolve } from "node:path";
import { config } from "../src/lib/config";
import { modelFor } from "../src/lib/routing";
import {
  DOCUMENT_KINDS,
  type DocumentKind,
  PATH_LABELS,
  schemas,
} from "../src/lib/document-model";
import { classify } from "../src/lib/documents";
import {
  extract,
  fromPath,
  REVIEW_THRESHOLD,
  route,
  type Source,
} from "../src/lib/extract";

// `pnpm extract <file or url> [--as invoice|email|letter|job]`: reads a
// document on the provider's small model and prints its record, how sure the
// model is of each field, and the fields to check. Without --as, it names the
// document's kind first. A file's path is read from where pnpm ran.

const USAGE = `Usage: pnpm extract <file or url> [--as ${DOCUMENT_KINDS.join("|")}]`;

function isKind(value: string | undefined): value is DocumentKind {
  return (DOCUMENT_KINDS as readonly (string | undefined)[]).includes(value);
}

function parse(args: string[]): { target: string; kind?: DocumentKind } {
  let target: string | undefined;
  let kind: DocumentKind | undefined;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--as") {
      const value = args[++index];
      if (!isKind(value))
        throw new Error(`--as takes ${DOCUMENT_KINDS.join(", ")}. ${USAGE}`);
      kind = value;
    } else if (!target && !arg.startsWith("--")) {
      target = arg;
    } else {
      throw new Error(`Unexpected "${arg}". ${USAGE}`);
    }
  }
  if (!target) throw new Error(USAGE);
  return { target, kind };
}

async function read(path: string): Promise<Source> {
  try {
    return await fromPath(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new Error(`There is no file at ${path}.`);
    throw error;
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log(USAGE);
    return;
  }
  const { target, kind: asked } = parse(args);
  const source: Source = /^https?:\/\//i.test(target)
    ? { kind: "url", url: target }
    : await read(resolve(config.callerDir ?? process.cwd(), target));
  const model = modelFor("extract");
  // Read as production reads it: a text PDF as its text, a scan as the file.
  const { path, source: routed } = await route(source);
  const kind = asked ?? (await classify(routed, model));
  console.log(`${asked ? kind : `${kind} (classified)`}, ${PATH_LABELS[path]}`);

  const result = await extract(routed, schemas[kind], model);
  console.log(`\n${JSON.stringify(result.data, null, 2)}\n\nConfidence:`);
  const width = Math.max(
    ...Object.keys(result.confidence).map((field) => field.length),
  );
  for (const [field, score] of Object.entries(result.confidence)) {
    console.log(
      `  ${field.padEnd(width)}  ${score.toFixed(2)}${score < REVIEW_THRESHOLD ? "  check" : ""}`,
    );
  }
  console.log(
    `\n${result.review.length > 0 ? `Check: ${result.review.join(", ")}.` : "Nothing to check."}`,
  );
  const tokens = result.usage.inputTokens + result.usage.outputTokens;
  console.log(
    `${result.attempts} ${result.attempts === 1 ? "attempt" : "attempts"}, ${tokens.toLocaleString("en-US")} tokens for the record.`,
  );
}

// tsx runs this file as CommonJS, which has no top-level await.
main().catch((error: unknown) => {
  console.error(
    `Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
