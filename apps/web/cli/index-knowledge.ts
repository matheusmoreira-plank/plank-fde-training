import { closeDatabase } from "../src/lib/db";
import { voyageEmbedder } from "../src/lib/embeddings";
import { indexKnowledge } from "../src/lib/knowledge";

// `pnpm knowledge:index`: rebuilds the knowledge base's index in the database
// in DATABASE_URL, with embeddings when VOYAGE_API_KEY is set, both read from
// the web app's env file. A search builds the index by itself on first use;
// this rewrites every document's chunks.

const USAGE = "Usage: pnpm knowledge:index   (takes no arguments)";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    console.log(USAGE);
    return;
  }
  if (args.length > 0) {
    throw new Error(`Unexpected argument: ${args.join(" ")}\n${USAGE}`);
  }
  const embedder = voyageEmbedder();
  const started = Date.now();
  const report = await indexKnowledge({ embedder, force: true });
  console.log(
    `Indexed ${report.documents} documents in ${report.chunks} chunks, ${
      report.embeddings
        ? `with ${report.embeddings} embeddings`
        : "by words only (set VOYAGE_API_KEY for embeddings)"
    }, in ${((Date.now() - started) / 1000).toFixed(1)}s.`,
  );
}

// tsx runs this file as CommonJS, which has no top-level await.
main()
  .catch((error: unknown) => {
    console.error(
      `Error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  })
  .finally(() => closeDatabase());
