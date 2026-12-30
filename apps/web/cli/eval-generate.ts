import { randomUUID } from "node:crypto";
import {
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { generateText, Output } from "ai";
import { z } from "zod";
import { customer } from "../src/lib/customer";
import { closeDatabase, query } from "../src/lib/db";
import { schemas } from "../src/lib/document-model";
import {
  type Golden,
  goldenCase,
  inPool,
  type IntakeCase,
  intakeCase,
} from "../src/lib/eval";
import { labeledDocuments } from "../src/lib/eval-documents";
import { freeId, nextNumber, pairOf } from "../src/lib/eval-names";
import { triageSchema } from "../src/lib/intake";
import { listDocuments } from "../src/lib/knowledge";
import { customerSections } from "../src/lib/knowledge-tools";
import { PRIORITIES, TEAMS } from "../src/lib/request-model";
import { modelFor, modelOf, routesFor } from "../src/lib/routing";
import { TENANTS } from "../src/lib/trace-model";
import { traceClock, withTrace } from "../src/lib/tracing";

// `pnpm eval:generate --task chat|triage|extract --count n`: writes candidate
// eval cases into content/eval/candidates/, which git ignores, for a person
// to review before any joins a set: a criterion stays only if the question
// asks for its fact, a forbidden phrase only if no right answer could say it,
// and a label only if the customer note's team table agrees.
//
// - chat: n cases, one per customer-facing document (faq and policies), to
//   chat.json, each answered from its document.
// - triage: the n most recent requests with a body, as they were filed, and
//   n messages written in their voice, one per team and priority in order,
//   to intake.json.
// - extract: n documents, an invoice, an email, a letter and a job posting
//   in turn, each with the record it should be read as, cut to the fields
//   the set's cases of that kind label, to documents/ and its expected.json.
//
// The candidates are written by the judge task's model, not the chat's, so
// the model under test doesn't write its own exam, and its calls are traced
// under eval, as eval/generate/<run>.

const EVAL = join(import.meta.dirname, "../content/eval");
const CANDIDATES = join(EVAL, "candidates");
const CONCURRENCY = 4;

function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(1);
}

const USAGE = "Usage: pnpm eval:generate --task chat|triage|extract --count n";

function readFlags() {
  try {
    return parseArgs({
      options: {
        task: { type: "string" },
        count: { type: "string", default: "12" },
      },
    }).values;
  } catch (error) {
    return fail(
      `${error instanceof Error ? error.message : String(error)}\n${USAGE}`,
    );
  }
}

const flags = readFlags();
const TASKS = ["chat", "triage", "extract"] as const;
const task =
  TASKS.find((name) => name === flags.task) ??
  fail(`--task is ${TASKS.join(", ")}, not "${flags.task}".\n${USAGE}`);
const count = Number(flags.count);
if (!Number.isInteger(count) || count < 1 || count > 40) {
  fail(`--count is a whole number from 1 to 40, not "${flags.count}".`);
}

const model = () => modelFor("judge", { fallback: false });
// This run's calls, named with its id, so its cost leaves out another run's.
const generating = {
  tenant: TENANTS.eval,
  name: `eval/generate/${randomUUID().slice(0, 8)}`,
};

async function existing<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(join(EVAL, file), "utf8")) as T;
}

// The candidates that fit the set's own schema, so a reviewed one always
// loads; the rest are named on the terminal and left out, as the set would
// refuse them.
function fitting<Case extends { id: string }>(
  candidates: Case[],
  schema: z.ZodType,
): Case[] {
  return candidates.filter((candidate) => {
    const fits = schema.safeParse(candidate);
    if (!fits.success) {
      console.error(
        `Left out ${candidate.id}, which doesn't fit the set: ${z.prettifyError(fits.error)}`,
      );
    }
    return fits.success;
  });
}

// The candidates an earlier run wrote that no review has taken yet: a run
// adds to them, never replaces them, and reserves their ids.
// The file is checked before the run adds to it, so one a reviewer left in
// another shape stops the run before any paid call, rather than taking the
// new candidates in memory and writing none.
async function pending<Item extends z.ZodType>(
  file: string,
  item: Item,
): Promise<z.infer<Item>[]> {
  return candidatesFile(file, z.array(item), "[]");
}

// A candidates file, parsed by its schema, or the empty value given when
// there is none.
async function candidatesFile<Schema extends z.ZodType>(
  file: string,
  schema: Schema,
  empty: string,
): Promise<z.infer<Schema>> {
  const parsed = schema.safeParse(
    JSON.parse((await readMissing(join(CANDIDATES, file))) ?? empty),
  );
  if (!parsed.success) {
    throw new Error(
      `content/eval/candidates/${file} isn't in a candidates file's shape: ${z.prettifyError(parsed.error)}`,
    );
  }
  return parsed.data;
}

// Writes a candidates file whole or not at all: to a file beside it, then
// renamed over it, so a run cut off mid-write leaves the earlier one.
async function writeWhole(path: string, text: string): Promise<void> {
  const draft = `${path}.${process.pid}.tmp`;
  await writeFile(draft, text);
  await rename(draft, path);
}

// A candidates list a run adds to one candidate at a time, each write
// whole, so a call that fails keeps the paid candidates before it. It
// returns how many it took.
function appender<Case>(file: string, start: Case[]) {
  const all = [...start];
  let saving: Promise<unknown> = Promise.resolve();
  let taken = 0;
  return {
    add(cases: Case[]): Promise<void> {
      if (cases.length === 0) return Promise.resolve();
      const saved = saving.then(async () => {
        all.push(...cases);
        await writeWhole(
          join(CANDIDATES, file),
          `${JSON.stringify(all, null, 2)}\n`,
        );
        taken += cases.length;
      });
      saving = saved.catch(() => undefined);
      return saved;
    },
    taken: () => taken,
  };
}

// A file's text, or undefined when there is no file. Any other failure
// stops the run: reading it as empty would have the run write over it.
async function readMissing(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

const chatCandidate = z.object({
  question: z
    .string()
    .describe(
      `A question a customer would ask ${customer.assistant} that this document answers, in their own words, without naming the document.`,
    ),
  criteria: z
    .array(z.string())
    .describe(
      "2 or 3 checks of a good answer, each checkable from the answer's text alone, each about a fact the question asks for, with the figure or rule the document gives. The last one is that the answer names the document, or another document that gives the same rule, as its source.",
    ),
  mustNotContain: z
    .array(z.string())
    .describe(
      "Usually empty. A phrase only a wrong answer could say, never a correct one: not in a negation, as 'not every 15 minutes' holds a wrong figure, nor because the document itself says it.",
    ),
});

// The customer-facing documents, the chat's sources, by path.
async function customerDocuments() {
  return (await listDocuments(customerSections)).sort((a, b) =>
    a.path.localeCompare(b.path),
  );
}

async function chat(): Promise<string> {
  // Each id is the document's, numbered when the set, a pending candidate
  // or this run has it.
  const earlier = await pending("chat.json", z.looseObject({ id: z.string() }));
  const taken = new Set(
    [...(await existing<{ id: string }[]>("golden.json")), ...earlier].map(
      ({ id }) => id,
    ),
  );
  // The documents with the fewest generated cases come first, in the set
  // and the candidates, so small batches cover every document in turn. A
  // case's id is its document's, numbered when taken.
  const generated = [
    ...(await existing<{ id: string; source: string }[]>("golden.json")).filter(
      ({ source }) => source === "synthetic",
    ),
    ...earlier,
  ].map(({ id }) => id);
  const casesOf = (base: string) =>
    generated.filter((id) => new RegExp(`^${base}(-\\d+)?$`).test(id)).length;
  const documents = (await customerDocuments())
    .map((document) => ({
      document,
      made: casesOf(`${document.section}-${document.slug}`),
    }))
    .sort((a, b) => a.made - b.made)
    .slice(0, count)
    .map(({ document }) => document);
  const candidates = appender("chat.json", earlier);
  await inPool(
    documents.map((document) => async () => {
      const { output } = await withTrace(generating, () =>
        generateText({
          model: model(),
          instructions: `You write test cases for ${customer.assistant}, a company's assistant that answers customers from the company's documents. Write one case from the document given, as its fields describe.`,
          prompt: `The document ${document.path}, "${document.title}":\n\n${document.body}`,
          output: Output.object({ schema: chatCandidate }),
          // Nothing is stored at OpenAI, as with the chat.
          providerOptions: { openai: { store: false } },
        }),
      );
      const candidate = {
        id: freeId(`${document.section}-${document.slug}`, taken),
        kind: "answer",
        question: output.question,
        criteria: output.criteria,
        mustNotContain: output.mustNotContain,
        mustCall: [],
        source: "synthetic",
        smoke: false,
        // For the review: the document it was written from.
        document: document.path,
      } satisfies Golden & { document: string };
      await candidates.add(fitting([candidate], goldenCase));
    }),
    CONCURRENCY,
  );
  return `${candidates.taken()} chat cases in content/eval/candidates/chat.json`;
}

const message = z.object({
  message: z
    .string()
    .describe(
      "The message, as the employee would type it: the issue, where, since when, what it stops, and any deadline, in 1 to 3 sentences, with no greeting or sign-off.",
    ),
});

async function triage(): Promise<string> {
  // The set and the candidates no review has taken yet.
  type Held = { id: string; message: string; source: string };
  const earlier = await pending(
    "intake.json",
    z.looseObject({ id: z.string(), message: z.string(), source: z.string() }),
  );
  const set = [...(await existing<Held[]>("intake.json")), ...earlier];
  const inSet = set.map(({ id }) => id);
  // The most recent requests with a body, one per body, as people wrote them,
  // leaving out the bodies the set or a candidate holds: an older request
  // with the same body would add the same message twice.
  const rows = z
    .array(
      z.object({
        id: z.string(),
        details: z.string(),
        team: z.enum(TEAMS),
        priority: z.enum(PRIORITIES),
      }),
    )
    .parse(
      // One request per body, its latest, then the latest of those.
      await query(
        `select id, details, team, priority from (
           select distinct on (details) id::text, details, team, priority,
             created_at, seq
           from requests
           where btrim(details) <> ''
             and details <> all($2::text[])
           order by details, created_at desc, seq desc
         ) latest
         order by created_at desc, seq desc
         limit $1`,
        [count, set.map(({ message }) => message)],
      ),
    );
  // How people write, for the written messages: the most recent bodies,
  // whether or not the set holds them, so a set that has taken every
  // request still has their voice.
  const voices = z
    .array(z.object({ details: z.string() }))
    .parse(
      await query(
        `select details from (
           select distinct on (details) details, created_at, seq
           from requests where btrim(details) <> ''
           order by details, created_at desc, seq desc
         ) latest
         order by created_at desc, seq desc
         limit $1`,
        [count],
      ),
    )
    .map(({ details }) => details);
  if (voices.length === 0) {
    console.error(
      "No request has a body to take a voice from, so the messages are written in none: review them with that in mind.",
    );
  }
  // Every id the set, a candidate or this run holds: a sampled id is its
  // request's first 8 characters, which 2 requests can share.
  const taken = new Set(inSet);
  const sampled = rows.map((row): IntakeCase & { request: string } => ({
    id: freeId(`request-${row.id.slice(0, 8)}`, taken),
    message: row.details,
    team: row.team,
    priority: row.priority,
    source: "trace",
    smoke: false,
    // For the review: the request it was sampled from.
    request: row.id,
  }));
  // The turns go on from the written messages the set and the candidates
  // hold, so a run starts where the last one left off, and the teams and
  // priorities interleave (pairOf).
  const start = set.filter(({ source }) => source === "synthetic").length;
  // The sampled requests are saved first, then each written message as it
  // comes.
  const candidates = appender("intake.json", earlier);
  await candidates.add(fitting(sampled, intakeCase));
  await inPool(
    Array.from({ length: count }, (_, index) => async () => {
      const { team, priority } = pairOf(start + index, TEAMS, PRIORITIES);
      const voice = voices.length > 0 ? voices[index % voices.length] : "";
      const { output } = await withTrace(generating, () =>
        generateText({
          model: model(),
          instructions: `You write messages that employees of ${customer.company.name}, ${customer.company.about}, send to ${customer.assistant}, its operations assistant, which files each as a request for a team. Write one about a new issue that belongs to the team and priority given, by these rules.\n\nTeams: ${triageSchema.shape.team.description}\n\nPriorities: ${triageSchema.shape.priority.description}`,
          prompt: `Team: ${team}. Priority: ${priority}.${voice ? `\n\nA request someone filed, for how people write, not for its topic:\n${voice}` : ""}`,
          output: Output.object({ schema: message }),
          // A real request's body goes in, so nothing is stored at OpenAI.
          providerOptions: { openai: { store: false } },
        }),
      );
      const written = {
        id: freeId(`${team}-${priority}`, taken),
        message: output.message,
        team,
        priority,
        source: "synthetic",
        smoke: false,
      } satisfies IntakeCase;
      await candidates.add(fitting([written], intakeCase));
    }),
    CONCURRENCY,
  );
  return `${candidates.taken()} triage candidates, sampled and written, in content/eval/candidates/intake.json`;
}

// How each kind is written down: invoices and letters as pages Chrome
// renders, emails as text and job postings as pages read as text.
// The kinds the labeled set holds, which a candidate is written in. A
// contract arrives as a Word file, measured by pnpm formats on its own set
// (content/eval/contracts.json).
const GENERATED_KINDS = ["invoice", "email", "letter", "job"] as const;

const EXTENSION = {
  invoice: "html",
  email: "txt",
  letter: "html",
  job: "html",
} as const;

// What each document is about, in turn, so documents written at once don't
// come out alike.
const SUBJECTS = {
  invoice: [
    "office cleaning for a month",
    "a software subscription for a team",
    "catering for a company event",
    "repairs to a delivery van",
    "printing brochures",
    "office furniture",
  ],
  email: [
    "a colleague announcing a change, asking for nothing",
    "a customer asking a question about their account",
    "an employee asking for days off",
    "a supplier complaining about a late payment",
    "a manager asking for a report by a date",
  ],
  letter: [
    "a filled-in form asking for equipment",
    "a bank's notice of a change to an account's terms",
    "a landlord's letter about a rent increase",
    "a supplier's letter asking to confirm an order",
  ],
  job: [
    "a nurse at a hospital",
    "a warehouse supervisor",
    "a remote customer support agent",
    "a senior accountant",
    "a frontend developer",
  ],
} as const satisfies Record<
  (typeof GENERATED_KINDS)[number],
  readonly string[]
>;

async function extract(): Promise<string> {
  const labeled = await labeledDocuments();
  const folder = join(CANDIDATES, "documents");
  await mkdir(folder, { recursive: true });
  // The earlier batches' labels stay beside their documents until the review
  // takes them, and each new document's label is written with it, one at a
  // time: a run adds to the manifest, never replaces it, and a call that
  // fails leaves no document without its label.
  const manifest = join(folder, "expected.json");
  const labels: Record<string, unknown> = await candidatesFile(
    "documents/expected.json",
    z.record(
      z.string(),
      z.looseObject({
        kind: z.enum(GENERATED_KINDS),
        fields: z.record(z.string(), z.unknown()),
      }),
    ),
    "{}",
  );
  let saving: Promise<unknown> = Promise.resolve();
  const save = (file: string, label: unknown, content: string) => {
    const saved = saving.then(async () => {
      const document = join(folder, file);
      await writeFile(document, content);
      labels[file] = label;
      try {
        await writeWhole(manifest, `${JSON.stringify(labels, null, 2)}\n`);
      } catch (error) {
        // A document whose label couldn't be saved goes too, so none is
        // left without one.
        delete labels[file];
        await rm(document, { force: true });
        throw error;
      }
    });
    saving = saved.catch(() => undefined);
    return saved;
  };
  // Every file the set's folder and the candidates hold, so no number is
  // given twice.
  const files = [
    ...(await readdir(join(EVAL, "documents"))),
    ...(await readdir(folder)),
  ];
  const numbers = new Map(
    GENERATED_KINDS.map((kind) => [kind, nextNumber(kind, files) - 1]),
  );
  // Each document takes the kind with the fewest generated so far, in the
  // set and the candidates, so small batches still cover every kind, and a
  // kind whose document failed comes first the next time.
  const made = new Map<string, number>(
    GENERATED_KINDS.map((kind) => [
      kind,
      labeled.filter(
        (document) => document.kind === kind && document.source === "synthetic",
      ).length +
        Object.values(labels).filter(
          (label) => (label as { kind?: string }).kind === kind,
        ).length,
    ]),
  );
  const jobs = Array.from({ length: count }, () => {
    const kind = GENERATED_KINDS.reduce((fewest, next) =>
      (made.get(next) ?? 0) < (made.get(fewest) ?? 0) ? next : fewest,
    );
    made.set(kind, (made.get(kind) ?? 0) + 1);
    const number = (numbers.get(kind) ?? 0) + 1;
    numbers.set(kind, number);
    return {
      kind,
      file: `${kind}-${number}.${EXTENSION[kind]}`,
      turn: number,
    };
  });
  const records = await inPool(
    jobs.map(({ kind, file, turn }) => async () => {
      const examples = labeled.filter((document) => document.kind === kind);
      // The fields the set's cases of this kind label, and nothing else.
      const shape = (schemas[kind] as z.ZodObject).shape;
      const record = z.object(
        Object.fromEntries(
          [...new Set(examples.flatMap(({ fields }) => Object.keys(fields)))]
            .filter((field) => field in shape)
            .map((field) => [field, shape[field]]),
        ),
      );
      const example = await readFile(
        join(EVAL, "documents", examples[turn % examples.length].file),
        "utf8",
      );
      const subject = SUBJECTS[kind][turn % SUBJECTS[kind].length];
      const { output } = await withTrace(generating, () =>
        generateText({
          model: model(),
          instructions: `You write test documents for a reader that turns documents into records. Write one complete ${kind}, ${EXTENSION[kind] === "txt" ? "as plain text" : "as one HTML page with inline styles"}, like the example in form but with other parties, places, items and numbers, then the record it should be read as. A value in the record is what the document states, or null when it doesn't.`,
          prompt: `Make it about ${subject}.\n\nAn example ${kind}:\n\n${example}`,
          output: Output.object({
            schema: z.object({
              content: z.string().describe(`The whole ${kind}`),
              record,
            }),
          }),
          providerOptions: { openai: { store: false } },
        }),
      );
      await save(
        file,
        { kind, source: "synthetic", fields: output.record },
        `${output.content.trim()}\n`,
      );
      return file;
    }),
    CONCURRENCY,
  );
  return `${records.length} documents in content/eval/candidates/documents/`;
}

async function main() {
  // The writer must not be the model its cases will score, as ROUTES can
  // make it. Both are read off the routes, so the tested model's provider
  // needs no key.
  const writer = modelOf(routesFor("judge")[0]).id;
  const tested = modelOf(routesFor(task)[0]).id;
  if (writer === tested) {
    fail(
      `The judge task's route gives ${writer}, which the ${task} task runs on too, so it would write its own exam: set ROUTES=judge=<another route>.`,
    );
  }
  // One chat case per document: a count past them would come back short.
  // Checked before the lock, which an exit would leave behind.
  if (task === "chat") {
    const documents = (await customerDocuments()).length;
    if (count > documents) {
      fail(
        `--count for the chat is at most ${documents}, one case per customer-facing document.`,
      );
    }
  }
  await mkdir(CANDIDATES, { recursive: true });
  // One run per task at a time: 2 would read the same candidates and
  // overwrite each other's. A run that died leaves its lock behind.
  const lock = join(CANDIDATES, `${task}.lock`);
  const held = await open(lock, "wx").catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return fail(
      `Another pnpm eval:generate --task ${task} is running. If none is, one died: remove content/eval/candidates/${task}.lock.`,
    );
  });
  let started: Date;
  let made: string;
  try {
    // The database answers before any call is paid for, as each call's
    // trace goes there and a lost trace is only logged; its clock dates
    // them.
    started = await traceClock();
    made =
      task === "chat"
        ? await chat()
        : task === "triage"
          ? await triage()
          : await extract();
  } finally {
    await held.close();
    await rm(lock, { force: true });
  }
  const [row] = await query(
    `select coalesce(sum(dollars), 0)::float8 as dollars from traces
     where tenant = $1 and name = $2 and time >= $3`,
    [generating.tenant, generating.name, started.toISOString()],
  );
  const spent = z.object({ dollars: z.number() }).parse(row);
  console.log(
    `Wrote ${made}, for $${spent.dollars.toFixed(2)}. Review each before it joins a set.`,
  );
}

main()
  .catch((error: unknown) =>
    fail(error instanceof Error ? error.message : String(error)),
  )
  .finally(() => closeDatabase());
