import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { Contract } from "@/lib/document-model";
import type { Order } from "@/lib/sales-export";
import { same } from "@/lib/same";

// The measurement behind each format's path (Day 31, pnpm formats): the
// contracts set, the questions about the seeded export with the answers
// plain code finds, and how an answer is scored.

export const CONTRACTS = path.join(
  process.cwd(),
  "content",
  "eval",
  "contracts.json",
);

const block = z.union([z.string(), z.array(z.array(z.string()))]);

export const labeledContract = z.object({
  id: z.string(),
  // The Word file's paragraphs and tables, its changes written inline as
  // [-deleted-][+inserted+] (src/lib/docx.ts).
  blocks: z.array(block).min(1),
  expected: z.object({
    title: z.string(),
    parties: z.array(z.string()).min(2),
    effective: z.string().nullable(),
    end: z.string().nullable(),
    noticeDays: z.number().nullable(),
    governingLaw: z.string().nullable(),
    changes: z.array(
      z.object({ kind: z.enum(["insertion", "deletion"]), text: z.string() }),
    ),
  }),
});
export type LabeledContract = z.infer<typeof labeledContract>;

export async function labeledContracts(
  file = CONTRACTS,
): Promise<LabeledContract[]> {
  return z
    .array(labeledContract)
    .parse(JSON.parse(await readFile(file, "utf8")));
}

const words = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

// A contract's graded items, each field and each tracked change, and the
// ones that came out wrong. The fields are scored with same, as the
// extraction eval scores them; the changes in order, each with its exact
// text, so a deletion of 300 is no deletion of 30, and a change the record
// adds, or repeats, counts as wrong too.
export function scoreContract(
  expected: LabeledContract["expected"],
  record: Contract,
): { scored: number; wrong: string[] } {
  const checks: [string, boolean][] = [
    ["title", same(expected.title, record.title)],
    ...expected.parties.map((name): [string, boolean] => [
      `party ${name}`,
      record.parties.some((party) => same(name, party.name)),
    ]),
    ["effective", same(expected.effective, record.effective)],
    ["end", same(expected.end, record.end)],
    ["noticeDays", same(expected.noticeDays, record.termination.noticeDays)],
    ["governingLaw", same(expected.governingLaw, record.governingLaw)],
  ];
  // Each expected change matches the next change of its kind and text
  // after the one before it matched.
  let next = 0;
  const matched = new Set<number>();
  for (const change of expected.changes) {
    const at = record.changes.findIndex(
      (found, index) =>
        index >= next &&
        found.kind === change.kind &&
        words(found.text) === words(change.text),
    );
    checks.push([`${change.kind} "${change.text.trim()}"`, at >= 0]);
    if (at >= 0) {
      matched.add(at);
      next = at + 1;
    }
  }
  record.changes.forEach((found, index) => {
    if (!matched.has(index)) {
      checks.push([`extra ${found.kind} "${found.text.trim()}"`, false]);
    }
  });
  return {
    scored: checks.length,
    wrong: checks.filter(([, right]) => !right).map(([name]) => name),
  };
}

export type Question = {
  question: string;
  // The name the answer must give, when it asks for one, and the figure.
  name?: string;
  figure: number;
};

const sum = (orders: readonly Order[], key: "revenue" | "quantity") =>
  orders.reduce((total, order) => total + order[key], 0);

function top(
  orders: readonly Order[],
  by: (order: Order) => string,
  key: "revenue" | "quantity",
): { name: string; figure: number } {
  const totals = new Map<string, number>();
  for (const order of orders) {
    totals.set(by(order), (totals.get(by(order)) ?? 0) + order[key]);
  }
  const [name, figure] = [...totals].sort((a, b) => b[1] - a[1])[0];
  return { name, figure };
}

// The 5 questions, with what plain code finds over the same orders.
export function salesQuestions(orders: readonly Order[]): Question[] {
  const december = orders.filter((order) => order.date.startsWith("2026-12"));
  const third = orders.filter(
    (order) => order.date >= "2026-07-01" && order.date <= "2026-09-30",
  );
  const march = orders.filter((order) => order.date.startsWith("2026-03"));
  return [
    {
      question:
        "Which sales rep brought in the most revenue in December 2026, and how much?",
      ...top(december, (order) => order.rep, "revenue"),
    },
    {
      question: "What was the total revenue in the third quarter of 2026?",
      figure: sum(third, "revenue"),
    },
    {
      question: "How many orders did the West region place in 2026?",
      figure: orders.filter((order) => order.region === "West").length,
    },
    {
      question: "Which product sold the most units, and how many units?",
      ...top(orders, (order) => order.product, "quantity"),
    },
    {
      question: "What was the average order value in March 2026?",
      figure: sum(march, "revenue") / march.length,
    },
  ];
}

const SCALES: Record<string, number> = {
  k: 1e3,
  thousand: 1e3,
  m: 1e6,
  million: 1e6,
  bn: 1e9,
  billion: 1e9,
};

// Whether a text states a figure to the precision it is written in:
// "$2.2 million" states 2,199,846, as a tenth of a million is its
// precision, and "2,785 orders" doesn't state 2,784.
export function states(text: string, figure: number): boolean {
  const numbers = text.matchAll(
    /(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?:\s*(thousand|million|billion|bn|k|m)\b)?/gi,
  );
  for (const [, whole, decimals = "", scale] of numbers) {
    const factor = scale ? SCALES[scale.toLowerCase()] : 1;
    const value =
      Number(`${whole.replace(/,/g, "")}.${decimals || "0"}`) * factor;
    const precision = 10 ** -decimals.length * factor;
    if (Math.abs(value - figure) <= precision / 2 + 1e-9) return true;
  }
  return false;
}

// An answer is right when it names what the code found and states its
// figure.
export function answerRight(question: Question, answer: string): boolean {
  return (
    (!question.name ||
      answer.toLowerCase().includes(question.name.toLowerCase())) &&
    states(answer, question.figure)
  );
}
