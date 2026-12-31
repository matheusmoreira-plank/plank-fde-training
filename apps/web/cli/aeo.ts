import { randomUUID } from "node:crypto";
import {
  askAndKeep,
  BUYER_QUESTIONS,
  claude,
  FORMS,
  isOurs,
} from "../src/lib/citations";
import { closeDatabase } from "../src/lib/db";

// `pnpm aeo`: one run of the citation measurement (Day 38): each assistant
// asked each of the 5 buyer questions, as they name WorkBot and as a buyer
// asks with no name, with its web search on, each answer's sources kept in
// the citations table under the run's id (src/lib/citations.ts). The
// Monday job, aeo-watch (src/inngest/aeo-watch.ts), runs the same. Claude
// is the one assistant with a key; it costs about 30 cents a run.

const ASSISTANTS = [claude()];

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

async function main() {
  const run = `aeo-${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}`;
  console.log(
    `Run ${run}: ${ASSISTANTS.length} assistant, ${BUYER_QUESTIONS.length} questions, ${FORMS.length} forms each.\n`,
  );
  console.log(
    "| Assistant | Question | Form | WorkBot cited | Sources | First sentence |",
  );
  console.log("| --- | --- | --- | --- | --- | --- |");
  let cited = 0;
  let asked = 0;
  for (const assistant of ASSISTANTS) {
    for (const question of BUYER_QUESTIONS) {
      for (const form of FORMS) {
        const row = await askAndKeep(run, assistant, question, form);
        asked++;
        if (row.ours) cited++;
        const hosts = [
          ...new Set(row.sources.map((source) => hostOf(source.url))),
        ];
        const ours = row.sources.filter((source) => isOurs(source.url)).length;
        console.log(
          `| ${assistant.name} | ${question.slug} | ${form} | ${row.error ? `failed: ${row.error}` : row.ours ? `yes (${ours})` : "no"} | ${hosts.slice(0, 4).join(", ")}${hosts.length > 4 ? ` +${hosts.length - 4}` : ""} | ${row.opening.replace(/\|/g, "/").slice(0, 120)} |`,
        );
      }
    }
  }
  console.log(`\nWorkBot cited in ${cited} of ${asked} answers.`);
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => closeDatabase());
