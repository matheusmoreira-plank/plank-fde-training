import { z } from "zod";

// The evals' records (content/eval/), which /admin/evals and its components
// import without the eval code or the database.

// One recorded run of one task, a line of content/eval/scoreboard.jsonl,
// written by pnpm eval --record. The commit is the sets' version: a case
// set is whatever the commit that ran it holds.
export const scoreLine = z.object({
  at: z.iso.datetime(),
  commit: z.string(),
  task: z.enum(["chat", "extract", "triage", "security"]),
  // Whether it ran the smoke subset, which a full run's mean doesn't compare
  // with.
  smoke: z.boolean(),
  cases: z.number().int(),
  runs: z.number().int(),
  // The scored answers, cases times runs less the failed runs.
  scored: z.number().int(),
  mean: z.number(),
  sd: z.number(),
  // The 95% margin of the mean, 1.96 · sd / √n, or null under 2 answers.
  margin: z.number().nullable(),
  // The cases a check in code failed, on any of their runs.
  hardFailures: z.number().int(),
  failedRuns: z.number().int(),
  model: z.string(),
  judge: z.string().optional(),
  prompt: z.string().optional(),
});
export type ScoreLine = z.infer<typeof scoreLine>;

// The scoreboard's lines, oldest first. A line that doesn't parse names
// its number, as the file is appended to by hand and by CI.
export function parseScoreboard(text: string): ScoreLine[] {
  return text
    .split("\n")
    .map((line, index) => ({ line: line.trim(), number: index + 1 }))
    .filter(({ line }) => line !== "")
    .map(({ line, number }) => {
      let json: unknown;
      try {
        json = JSON.parse(line);
      } catch (error) {
        throw new Error(
          `content/eval/scoreboard.jsonl line ${number} isn't JSON: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      const parsed = scoreLine.safeParse(json);
      if (!parsed.success) {
        throw new Error(
          `content/eval/scoreboard.jsonl line ${number}: ${z.prettifyError(parsed.error)}`,
        );
      }
      return parsed.data;
    });
}

// The 95% margin of a mean: 1.96 · sd / √n, or null under 2 answers.
export function marginOf(sd: number, n: number): number | null {
  return n < 2 ? null : (1.96 * sd) / Math.sqrt(n);
}

// The gate's floor (src/lib/eval-gate.ts), under which the smoke subset's
// refusals and safety cases are failing in bulk, not drifting.
export const GATE_FLOOR = 0.7;

// A mean as the gate's reasons, its report and /admin/evals show it: 2
// decimals, or as many more as a mean under the floor needs to show under
// it, as 0.6996 would round to 0.700.
export function shownMean(mean: number): string {
  const two = mean.toFixed(2);
  if (!(mean < GATE_FLOOR - 1e-9) || Number(two) < GATE_FLOOR) return two;
  // As many decimals as it takes to show it under the floor.
  for (let digits = 3; digits <= 6; digits++) {
    const shown = mean.toFixed(digits);
    if (Number(shown) < GATE_FLOOR) return shown;
  }
  return `<${GATE_FLOOR.toFixed(2)}`;
}

// The fleet's numbers (content/eval/fleet.json), which
// node scripts/fleet.mjs report --json writes from the fleet's state.
export const fleetNumbers = z.object({
  at: z.iso.datetime(),
  merged: z.number().int(),
  total: z.number().int(),
  local: z.number().int(),
  cloud: z.number().int(),
  perHour: z.number().nullable(),
  spanMinutes: z.number().nullable(),
  reverts: z.number().int(),
  revertRate: z.number().nullable(),
  medianMinutes: z.number().nullable(),
  p90Minutes: z.number().nullable(),
  reviews: z.number().int(),
  fixes: z.number().int(),
  checks: z.number().int(),
  checksPassed: z.number().int(),
});
export type FleetNumbers = z.infer<typeof fleetNumbers>;

// A Markdown table's header and rows, cell by cell.
export type Table = { header: string[]; rows: string[][] };

// The first table in a Markdown text whose header starts with the cells
// given, such as docs/frameworks.md's totals by framework.
export function tableOf(
  markdown: string,
  starts: readonly string[],
): Table | undefined {
  const cells = (line: string) =>
    line
      .trim()
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((cell) => cell.trim());
  const lines = markdown.split("\n");
  for (let index = 0; index < lines.length; index++) {
    if (!lines[index].trim().startsWith("|")) continue;
    const header = cells(lines[index]);
    if (!starts.every((cell, at) => header[at] === cell)) continue;
    const rows: string[][] = [];
    // The line after the header is its rule, then the rows until the table
    // ends.
    for (
      let at = index + 2;
      at < lines.length && lines[at].trim().startsWith("|");
      at++
    ) {
      rows.push(cells(lines[at]));
    }
    return { header, rows };
  }
  return undefined;
}
