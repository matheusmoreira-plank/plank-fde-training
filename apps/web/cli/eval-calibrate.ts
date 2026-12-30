import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  copyFile,
  open,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { closeDatabase } from "../src/lib/db";
import {
  agreement,
  agrees,
  answer,
  askJudge,
  GOLDEN_KINDS,
  type Golden,
  goldenSet,
  inPool,
  type LabelEntry,
  labelSet,
} from "../src/lib/eval";
import { SYSTEM_PROMPT_NAME } from "../src/lib/prompt-model";
import { liveVersion } from "../src/lib/prompts";
import { modelFor } from "../src/lib/routing";
import { SYSTEM_PROMPT } from "../src/lib/system-prompt";
import { TENANTS } from "../src/lib/trace-model";
import { withTrace } from "../src/lib/tracing";
import { asOperator } from "../src/lib/acting";

// A terminal program's tools act as the operator, an admin (src/lib/acting.ts).
asOperator();

// `pnpm eval:calibrate [--collect n]`: how far to trust the judge. With
// --collect, it answers n golden cases on the chat's route and the live
// prompt version, the kinds in turn, and writes the replies to
// content/eval/labels.json, each with an empty human field. A person scores
// each reply there, from 0 to 1 against its criteria, with a note where the
// score isn't 1. Without it, the judge task's model scores the same replies,
// with no check in code before it, and the program prints each pair, then
// "Agreement k of n": the replies where the judge came within 0.25 of the
// person, and how far above the person it scores on average. The labels
// file is the only place a person's scores live; the judge never sees them.

const EVAL = join(import.meta.dirname, "../content/eval");
const LABELS = join(EVAL, "labels.json");
const CONCURRENCY = 4;

function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(1);
}

const USAGE = "Usage: pnpm eval:calibrate [--collect n]";

function readFlags() {
  try {
    return parseArgs({ options: { collect: { type: "string" } } }).values;
  } catch (error) {
    return fail(
      `${error instanceof Error ? error.message : String(error)}\n${USAGE}`,
    );
  }
}

const flags = readFlags();
const collect = flags.collect === undefined ? undefined : Number(flags.collect);
if (
  collect !== undefined &&
  (!Number.isInteger(collect) || collect < 1 || collect > 50)
) {
  fail(`--collect is a whole number from 1 to 50, not "${flags.collect}".`);
}

// The labels file's text, or undefined when there is none.
async function labelsText(): Promise<string | undefined> {
  try {
    return await readFile(LABELS, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function labels(): Promise<LabelEntry[] | undefined> {
  const text = await labelsText();
  return text === undefined ? undefined : labelSet.parse(JSON.parse(text));
}

// One line of a reply or a note on a table row.
function oneLine(text: string, max = 90): string {
  const line = text.replace(/\s+/g, " ").replace(/\|/g, "/").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

async function gather(n: number): Promise<void> {
  // A person's scores are kept: collecting again would write over them, and
  // so would a run that replaced scores saved while it ran.
  const before = await labelsText();
  // A model's stand-in scores may be replaced; a person's are refused. The
  // check reads the very text the run will compare and replace.
  const kept = before === undefined ? [] : labelSet.parse(JSON.parse(before));
  if (kept.some(({ human }) => human !== null)) {
    fail(
      "content/eval/labels.json holds a person's scores. Move it aside before collecting new replies.",
    );
  }
  const cases = goldenSet.parse(
    JSON.parse(await readFile(join(EVAL, "golden.json"), "utf8")),
  );
  // One reply per case: a count past them would come back short.
  if (n > cases.length) {
    fail(`--collect is at most ${cases.length}, one reply per golden case.`);
  }
  // The kinds in turn, each kind's cases in the set's order.
  const byKind = GOLDEN_KINDS.map((kind) =>
    cases.filter((golden) => golden.kind === kind),
  );
  const chosen = [];
  for (let round = 0; chosen.length < n; round++) {
    const before = chosen.length;
    for (const group of byKind) {
      if (round < group.length && chosen.length < n) chosen.push(group[round]);
    }
    if (chosen.length === before) break;
  }
  // One collection at a time: 2 would write over each other's replies.
  const lock = `${LABELS}.lock`;
  const held = await open(lock, "wx").catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return fail(
      "Another pnpm eval:calibrate --collect is running. If none is, one died: remove content/eval/labels.json.lock.",
    );
  });
  try {
    await collectInto(chosen, before);
  } finally {
    await held.close();
    await rm(lock, { force: true });
  }
}

// Answers the chosen cases and puts the replies in the labels file.
async function collectInto(
  chosen: Golden[],
  before: string | undefined,
): Promise<void> {
  // This run's own name for its draft and for the file it sets aside: a
  // process id can come back, and would write over a file kept before.
  const runId = randomUUID().slice(0, 8);
  const prompt = await liveVersion(SYSTEM_PROMPT_NAME, SYSTEM_PROMPT);
  const model = modelFor("chat", { fallback: false });
  const entries = await inPool(
    chosen.map((golden) => async (): Promise<LabelEntry> => {
      const reply = await withTrace(
        {
          tenant: TENANTS.eval,
          name: "eval/calibrate/answer",
          prompt: prompt.label,
        },
        () => answer(golden, prompt.text, model),
      );
      return {
        case: golden.id,
        kind: golden.kind,
        question: golden.question,
        criteria: golden.criteria,
        reply: reply.text,
        model: model.modelId,
        human: null,
        note: "",
      };
    }),
    CONCURRENCY,
  );
  // Written whole beside it first, under this run's own name, and put in
  // only over the file as it was when the run began.
  const draft = `${LABELS}.${runId}.tmp`;
  await writeFile(draft, `${JSON.stringify(entries, null, 2)}\n`);
  if ((await labelsText()) !== before) {
    throw new Error(
      `content/eval/labels.json changed while the replies were collected, so it was left as it is; the new replies are in content/eval/labels.json.${runId}.tmp.`,
    );
  }
  // The file it replaces is always kept beside it, never deleted, and the
  // draft goes in by an exclusive copy, which works on any filesystem and
  // never replaces a file: one saved in the instant since stops the run
  // with all 3 kept.
  const previous = `${LABELS}.${runId}.previous`;
  const keptPrevious = await rename(LABELS, previous).then(
    () => true,
    (error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    },
  );
  // What was set aside must be the file the run began with: one saved in
  // the instant before goes back in place, and the run stops.
  if (keptPrevious && (await readFile(previous, "utf8")) !== before) {
    await copyFile(previous, LABELS, constants.COPYFILE_EXCL).then(
      () => rm(previous, { force: true }),
      () => undefined,
    );
    throw new Error(
      `content/eval/labels.json changed just before the new replies took its place, so it was left as it is; the new replies are in content/eval/labels.json.${runId}.tmp.`,
    );
  }
  try {
    await copyFile(draft, LABELS, constants.COPYFILE_EXCL);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error(
        `content/eval/labels.json was saved while the new replies were put in, so it was left as it is; the new replies are in content/eval/labels.json.${runId}.tmp${keptPrevious ? `, and the version before in content/eval/labels.json.${runId}.previous` : ""}.`,
      );
    }
    // The copy failed with no file in place: the one set aside goes back,
    // by an exclusive copy too, and stays beside it if a file came since.
    if (keptPrevious) {
      await copyFile(previous, LABELS, constants.COPYFILE_EXCL).then(
        () => rm(previous, { force: true }),
        () =>
          console.error(
            `The labels before are kept in content/eval/labels.json.${runId}.previous.`,
          ),
      );
    }
    throw error;
  }
  await rm(draft, { force: true });
  if (keptPrevious) {
    console.log(
      `The labels before are kept in content/eval/labels.json.${runId}.previous.`,
    );
  }
  console.log(
    `Wrote ${entries.length} replies to content/eval/labels.json, answered on ${model.modelId} with ${prompt.label}. Score each from 0 to 1 against its criteria in its human field, with a note where the score isn't 1, then run pnpm eval:calibrate.`,
  );
}

// A reply's score: a person's when there is one, else a model's that stood
// in for a person, else none.
function scoreOf(
  entry: LabelEntry,
): { score: number; note: string; by: "person" | "model" } | undefined {
  if (entry.human !== null) {
    return { score: entry.human, note: entry.note, by: "person" };
  }
  if (entry.standIn) {
    return {
      score: entry.standIn.score,
      note: entry.standIn.note,
      by: "model",
    };
  }
  return undefined;
}

async function calibrate(): Promise<void> {
  const entries = await labels();
  if (!entries || entries.length === 0) {
    fail(
      "There is no content/eval/labels.json to calibrate on: run pnpm eval:calibrate --collect 20 first.",
    );
  }
  const judgeModel = modelFor("judge", { fallback: false });
  console.log(`The judge is ${judgeModel.modelId}.`);
  const byModel = (entry: LabelEntry) => scoreOf(entry)?.by === "model";
  const stand = [
    ...new Set(entries.filter(byModel).map(({ standIn }) => standIn?.by ?? "")),
  ];
  if (stand.length > 0) {
    console.log(
      `${entries.filter(byModel).length} of ${entries.length} replies were scored by a model standing in for a person (${stand.join("; ")}). Its agreement is reported apart, and says little about how far a person would agree: put a person's scores in their place.`,
    );
  }
  // The models that answered, as each reply recorded them: the chat's route
  // may have changed since.
  const answered = [...new Set(entries.map(({ model }) => model ?? "unknown"))];
  console.log(`The replies were answered by ${answered.join(", ")}.`);
  if (answered.includes(judgeModel.modelId)) {
    console.log(
      "The judge answered some of them itself, so it grades its own replies there: read its agreement with care, or set ROUTES=judge=<another route>.",
    );
  }
  console.log("");
  const judged = await inPool(
    entries.map((entry) => async () => {
      const { score, reason } = await withTrace(
        { tenant: TENANTS.eval, name: "eval/calibrate/judge" },
        () => askJudge(entry, entry.reply, judgeModel),
      );
      return { entry, judge: score, reason };
    }),
    CONCURRENCY,
  );

  console.log(
    "| Case | Kind | Scorer | Score | Judge | The scorer's note | The judge's reason |",
  );
  console.log("| --- | --- | --- | --- | --- | --- | --- |");
  for (const { entry, judge, reason } of judged) {
    const scored = scoreOf(entry);
    const apart = !scored || agrees(scored.score, judge) ? "" : " **";
    console.log(
      `| ${entry.case} | ${entry.kind} | ${scored?.by ?? "none yet"} | ${scored ? scored.score.toFixed(2) : "—"} | ${judge.toFixed(2)}${apart} | ${oneLine(scored?.note ?? "") || "—"} | ${oneLine(reason)} |`,
    );
  }
  // A person's scores and a model's are never pooled into one rate, and an
  // unscored reply is in neither.
  const groups = [
    {
      label: "with people",
      rows: judged.filter(({ entry }) => scoreOf(entry)?.by === "person"),
    },
    {
      label: "with a model standing in for a person",
      rows: judged.filter(({ entry }) => byModel(entry)),
    },
  ];
  console.log("");
  for (const { label, rows } of groups) {
    if (rows.length === 0) continue;
    const { agree, of, offset } = agreement(
      rows.map(({ entry, judge }) => ({
        human: scoreOf(entry)?.score ?? 0,
        judge,
      })),
    );
    const partial = rows.filter(
      ({ entry }) => (scoreOf(entry)?.score ?? 0) < 1,
    ).length;
    console.log(
      `Agreement ${agree} of ${of}, ${label}: the judge came within 0.25 on ${agree} of ${of} replies, and scores ${offset >= 0 ? "+" : ""}${offset.toFixed(2)} from them on average. ${partial} of them got less than full marks, where the judge is tested most.`,
    );
  }
  // The replies no person has scored, a stand-in's included, the judge's
  // lowest first: the order a person reviews them in.
  const toReview = judged
    .filter(({ entry }) => entry.human === null)
    .sort((a, b) => a.judge - b.judge);
  if (toReview.length > 0) {
    const unscored = toReview.filter(({ entry }) => !scoreOf(entry)).length;
    console.log(
      `${toReview.length} of ${judged.length} replies have no person's score${unscored > 0 ? `, ${unscored} of them none at all, left out of the agreement` : ""}. Score them in content/eval/labels.json, the judge's lowest first: ${toReview.map(({ entry, judge }) => `${entry.case} (${judge.toFixed(2)})`).join(", ")}.`,
    );
  }
}

(collect === undefined ? calibrate() : gather(collect))
  .catch((error: unknown) =>
    fail(error instanceof Error ? error.message : String(error)),
  )
  .finally(() => closeDatabase());
