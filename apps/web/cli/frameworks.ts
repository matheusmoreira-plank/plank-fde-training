import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chatModel } from "../src/lib/chat";
import { closeDatabase } from "../src/lib/db";
import {
  openCheckpointer,
  runLangGraph,
} from "../src/lib/frameworks/langgraph";
import {
  FRAMEWORKS,
  type Framework,
  readTopics,
  RESEARCH_MODEL,
  type ResearchResult,
  type Topic,
} from "../src/lib/frameworks/researcher";
import { TENANTS } from "../src/lib/trace-model";
import { withTrace } from "../src/lib/tracing";

// `pnpm frameworks [--only name] [--topic id] [--thread id]`: runs the
// research agent on each framework (src/lib/frameworks/) and each topic in
// content/eval/topics.json, prints a row per run and the totals per
// framework, and keeps each run's report in .data/frameworks/, named for the
// framework and the run. --thread names the run and its LangGraph thread, so
// a run killed midway continues from its last checkpoint when it is started
// again with the same --topic and --thread, if DATABASE_URL is a Postgres
// address; without one, the checkpoints live in memory and end with the
// run, so --thread is refused. A finished thread isn't run again: its saved
// report is kept again.

const USAGE =
  "Usage: pnpm frameworks [--only langgraph] [--topic id] [--thread id]";

// The frameworks wired up so far.
const RUNNERS: Partial<Record<Framework, true>> = { langgraph: true };

// For the flags, read before anything is opened; main throws instead.
function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(1);
}

function readFlags() {
  try {
    return parseArgs({
      options: {
        only: { type: "string" },
        topic: { type: "string" },
        thread: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    }).values;
  } catch (error) {
    return fail(
      `${error instanceof Error ? error.message : String(error)}\n${USAGE}`,
    );
  }
}

const flags = readFlags();
if (flags.help) {
  console.log(USAGE);
  process.exit(0);
}

async function main() {
  const topics = await readTopics();
  // A flag given empty, as --topic="$TOPIC" with no TOPIC set, is refused
  // rather than read as left out, which would run every paid topic.
  const chosen =
    flags.topic !== undefined
      ? topics.filter((topic) => topic.id === flags.topic)
      : topics;
  if (chosen.length === 0) {
    throw new Error(
      `There is no topic "${flags.topic}". The topics are ${topics.map((topic) => topic.id).join(", ")}.`,
    );
  }
  const frameworks =
    flags.only !== undefined
      ? [flags.only]
      : FRAMEWORKS.filter((name) => RUNNERS[name]);
  for (const name of frameworks) {
    if (!(FRAMEWORKS as readonly string[]).includes(name)) {
      throw new Error(`--only is ${FRAMEWORKS.join(", ")}, not "${name}".`);
    }
    if (!RUNNERS[name as Framework])
      throw new Error(`${name} isn't wired up yet.`);
  }
  if (flags.thread !== undefined && chosen.length > 1) {
    throw new Error("--thread names one run, so it needs --topic.");
  }
  // The run's report is a file named for it, so its name is one a file can
  // hold as it is, well within a file name's 255 bytes, and 2 runs never
  // share a file, even where a file's name ignores case, as on macOS.
  if (flags.thread !== undefined && !/^[a-z0-9_-]{1,64}$/.test(flags.thread)) {
    throw new Error(
      `--thread is up to 64 lowercase letters, digits, - and _, not "${flags.thread}".`,
    );
  }

  // Made at a run's first model call, so a finished thread's report is kept
  // again without a model key.
  let made: ReturnType<typeof chatModel> | undefined;
  const model = () =>
    (made ??= chatModel({ provider: "anthropic", model: RESEARCH_MODEL }));
  const { checkpointer, durable, hold, close } = await openCheckpointer();
  // A thread outlives its run only in Postgres: in memory, a --thread
  // continues nothing, and its report would replace another run's.
  if (flags.thread !== undefined && !durable) {
    await close();
    throw new Error(
      "--thread continues a run from Postgres's checkpoints, and DATABASE_URL isn't a Postgres address. Leave --thread out to start a new run.",
    );
  }
  if (!durable && frameworks.includes("langgraph")) {
    console.warn(
      "Warning: without a Postgres DATABASE_URL, LangGraph keeps its checkpoints in memory, so a run that stops can't be continued.",
    );
  }
  const results: ResearchResult[] = [];
  try {
    console.log(
      "| Framework | Topic | Seconds | Tool calls | Tokens in | Tokens out | Dollars | Findings | Report |",
    );
    console.log("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const framework of frameworks as Framework[]) {
      for (const topic of chosen) {
        // The run's name, which LangGraph's thread takes too: each run keeps
        // its own report, and a run continued on its thread writes the same.
        // A new one is the topic, the time and 6 random hex digits, so 2
        // processes starting a topic in the same millisecond name 2 runs, in
        // at most 61 characters.
        const runId =
          flags.thread ??
          `${topic.id}-${Date.now()}-${randomBytes(3).toString("hex")}`;
        const result = await withTrace(
          { tenant: TENANTS.terminal, name: `frameworks/${framework}` },
          () => run(framework, topic, runId),
        );
        results.push(result);
        console.log(row(result));
        await keep(result, runId);
      }
    }
  } finally {
    await close();
  }
  console.log("");
  for (const framework of new Set(results.map((result) => result.framework))) {
    const own = results.filter((result) => result.framework === framework);
    const total = (pick: (result: ResearchResult) => number) =>
      own.reduce((sum, result) => sum + pick(result), 0);
    console.log(
      `${framework}: ${own.length} runs, ${(total((r) => r.ms) / 1000).toFixed(0)} s, ${total((r) => r.toolCalls)} tool calls, ${total((r) => r.usage.inputTokens)} tokens in, ${total((r) => r.usage.outputTokens)} out, $${total((r) => r.dollars).toFixed(4)}, ${total((r) => r.findings.length)} findings, ${own.filter((r) => r.report).length} reports.`,
    );
  }

  async function run(
    framework: Framework,
    topic: Topic,
    threadId: string,
  ): Promise<ResearchResult> {
    switch (framework) {
      case "langgraph": {
        // A generated thread is named before it starts, so a run killed
        // midway can be continued.
        if (durable && flags.thread === undefined) {
          console.log(
            `(${topic.id}: thread ${threadId}; if it stops, continue it with --topic ${topic.id} --thread ${threadId})`,
          );
        }
        const result = await runLangGraph({
          model,
          checkpointer,
          hold,
          topic: topic.id,
          question: topic.question,
          threadId,
        });
        if (result.thread === "resumed") {
          console.log(
            `(${topic.id}: thread ${threadId} continued from its last checkpoint)`,
          );
        }
        if (result.thread === "finished") {
          console.log(
            `(${topic.id}: thread ${threadId} had already finished; its saved report is kept again, and the row is its run's)`,
          );
        }
        return result;
      }
      default:
        throw new Error(`${framework} isn't wired up yet.`);
    }
  }
}

function row(result: ResearchResult): string {
  return `| ${result.framework} | ${result.topic} | ${(result.ms / 1000).toFixed(1)} | ${result.toolCalls} | ${result.usage.inputTokens} | ${result.usage.outputTokens} | ${result.dollars.toFixed(4)} | ${result.findings.length} | ${result.report ? "yes" : "no"} |`;
}

// The report and its findings, for reading after the run, in a file named
// for the run.
async function keep(result: ResearchResult, runId: string): Promise<void> {
  const folder = join(import.meta.dirname, "..", ".data", "frameworks");
  await mkdir(folder, { recursive: true });
  const findings = result.findings
    .map(
      (finding, index) => `${index + 1}. ${finding.text} [${finding.source}]`,
    )
    .join("\n");
  await writeFile(
    join(folder, `${result.framework}-${runId}.md`),
    `# ${result.framework}: ${result.topic} (${runId})\n\n${result.report ?? "(no report)"}\n\n## Findings\n\n${findings || "(none)"}\n`,
  );
}

// An error ends the run here, after the database is closed: a check that
// fails throws rather than exiting.
main()
  .catch((error: unknown) => {
    console.error(
      `Error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  })
  .finally(() => closeDatabase());
