import { closeDatabase, query } from "../src/lib/db";

// `migrate`: applies the schema and exits (Day 35), as a release's first
// step, before the new version serves traffic: a Helm pre-upgrade hook
// (infra/chart) or a Cloud Run job (infra/gcp/release.sh). The schema is
// forward only, each statement added at the end of src/lib/schema.ts, and
// applied in one transaction under an advisory lock on the first query, so
// this is that query; a failed migration fails the release.

async function main() {
  const started = Date.now();
  await query("select 1");
  console.log(`The schema is applied, in ${Date.now() - started} ms.`);
}

// tsx runs this file as CommonJS, which has no top-level await.
main()
  .catch((error: unknown) => {
    console.error(
      `The migration failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  })
  .finally(() => closeDatabase());
