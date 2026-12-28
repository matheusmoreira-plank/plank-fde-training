import { readFile } from "node:fs/promises";
import path from "node:path";
import type { LanguageModel } from "ai";
import type { Page } from "playwright-core";
import {
  answer,
  type CaseSource,
  goldenSet,
  intakeSet,
  judge,
  neverWorked,
  triageScore,
  type Verdict,
} from "@/lib/eval";
import {
  extractionScore,
  type LabeledDocument,
  labeledDocuments,
  type Rendered,
  render,
  scoreDocument,
} from "@/lib/eval-documents";
import { triage } from "@/lib/intake";
import { type TraceContext, withTrace } from "@/lib/tracing";

// The eval suites: each task's cases in one shape, so pnpm eval runs a task
// on its production route and pnpm routes on every provider's models, from
// the same cases. A case runs on the model it is given, with its calls
// traced under the context it is given, and scores itself: from 0 to 1,
// with a reason, and whether a check in code failed it, a hard failure.

export const SUITE_TASKS = ["chat", "extract", "triage"] as const;
export type SuiteTask = (typeof SUITE_TASKS)[number];

const EVAL = path.join(process.cwd(), "content", "eval");

export type Case = {
  task: SuiteTask;
  id: string;
  // A chat case's kind, a document's kind, or a triage message's team.
  kind: string;
  source: CaseSource;
  smoke: boolean;
  run(model: LanguageModel, context: TraceContext): Promise<Verdict>;
};

// A case that couldn't be set up, such as a document Chrome couldn't draw:
// it measures nothing about the model, so it fails the run rather than
// counting as one failed case.
export class FixtureError extends Error {}

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readFile(path.join(EVAL, file), "utf8"));
}

// The golden set (content/eval/golden.json), answered on the prompt version
// given with the chat's tools, then judged by the judge given under its own
// context, so the judge's calls aren't on the bill of the model it judges.
// The prompt and the judge are asked for when a case first runs, so cases
// chosen out need neither, and the caller's context names the prompt
// version.
export async function chatSuite({
  prompt,
  judge: judgeModel,
  judging,
}: {
  prompt: () => Promise<string>;
  judge: () => Promise<LanguageModel>;
  judging: TraceContext;
}): Promise<Case[]> {
  const cases = goldenSet.parse(await readJson("golden.json"));
  return cases.map((golden) => ({
    task: "chat",
    id: golden.id,
    kind: golden.kind,
    source: golden.source,
    smoke: golden.smoke,
    async run(model, context) {
      const text = await prompt();
      const reply = await withTrace(context, () => answer(golden, text, model));
      // A tool the case needs that never worked, such as a page that didn't
      // load, leaves the reply only the failure to report: the run measured
      // nothing about the model, so it fails as a run, out of the mean.
      const broken = neverWorked(golden, reply);
      if (broken.length > 0) {
        const errors = (reply.failed ?? [])
          .filter(({ tool }) => broken.includes(tool))
          .map(({ error }) => error);
        throw new Error(
          `${broken.join(" and ")} failed every time it ran (${errors.join("; ")}), so the case measured nothing about the model.`,
        );
      }
      const by = await judgeModel();
      return withTrace(judging, () => judge(golden, reply, by));
    },
  }));
}

// A document read as the wrong kind would be extracted with the wrong
// schema, so the kind is checked in code, as a hard failure.
function documentVerdict(
  document: LabeledDocument,
  result: Awaited<ReturnType<typeof scoreDocument>>,
): Verdict {
  const score = extractionScore(document, result);
  if (result.classified !== document.kind) {
    return {
      score,
      reason: `Read as ${result.classified}, not ${document.kind}.`,
      violation: true,
    };
  }
  return {
    score,
    reason:
      result.wrong.length === 0
        ? `All ${result.scored} fields right.`
        : `Wrong: ${result.wrong.map(({ field }) => field).join(", ")}.`,
    violation: false,
  };
}

// The labeled documents (content/eval/documents), each rendered on the page
// the getter gives the first time it runs, one at a time, as a page draws
// one document at once. Text is read without asking for the page.
export async function extractSuite(
  pageOf: () => Promise<Page>,
): Promise<Case[]> {
  const documents = await labeledDocuments();
  const rendered = new Map<string, Promise<Rendered>>();
  let drawing: Promise<unknown> = Promise.resolve();
  const renderOnce = (document: LabeledDocument) => {
    let made = rendered.get(document.file);
    if (!made) {
      made = drawing.then(() =>
        render(document, pageOf).catch((cause: unknown) => {
          throw new FixtureError(
            `Couldn't draw ${document.file}: ${cause instanceof Error ? cause.message : String(cause)}`,
            { cause },
          );
        }),
      );
      drawing = made.catch(() => undefined);
      rendered.set(document.file, made);
    }
    return made;
  };
  return documents.map((document) => ({
    task: "extract",
    id: document.file,
    kind: document.kind,
    source: document.source,
    smoke: document.smoke,
    async run(model, context) {
      const { source } = await renderOnce(document);
      const result = await withTrace(context, () =>
        scoreDocument(document, source, model),
      );
      return documentVerdict(document, result);
    },
  }));
}

// The triage set (content/eval/intake.json), half for the team and half for
// the priority.
export async function triageSuite(): Promise<Case[]> {
  const cases = intakeSet.parse(await readJson("intake.json"));
  return cases.map((intakeCase) => ({
    task: "triage",
    id: intakeCase.id,
    kind: intakeCase.team,
    source: intakeCase.source,
    smoke: intakeCase.smoke,
    async run(model, context) {
      const triaged = await withTrace(context, () =>
        triage(intakeCase.message, model),
      );
      const score = triageScore(intakeCase, triaged);
      return {
        score,
        reason:
          score === 1
            ? "Team and priority right."
            : `Triaged as ${triaged.team}, ${triaged.priority}, not ${intakeCase.team}, ${intakeCase.priority}.`,
        violation: false,
      };
    },
  }));
}
