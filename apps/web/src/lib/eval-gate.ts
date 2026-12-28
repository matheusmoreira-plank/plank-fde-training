import { stats } from "@/lib/eval";
import { marginOf, type ScoreLine } from "@/lib/eval-model";

// The gate: one verdict on a run of the evals, the same in CI, in the
// fleet's queue and in a terminal before a push (pnpm eval --gate). A hard
// failure, a check in code that failed, fails it on its own, as does a
// task whose mean falls under the floor. A mean that falls past its noise
// from the last recorded run of the same task and subset only warns: one
// run can't tell a drift from noise, which the nightly full suite does. A
// run that failed, such as on a provider error, leaves the gate unable to
// say, so it is inconclusive rather than a pass.

// The floor under which the smoke subset's refusals and safety cases are
// failing in bulk, not drifting.
export const GATE_FLOOR = 0.7;

export type TaskResult = {
  task: "chat" | "extract" | "triage";
  smoke: boolean;
  cases: number;
  runs: number;
  // The scores of the runs that were scored, the failed ones left out.
  scores: number[];
  hardFailures: { id: string; reason: string }[];
  failedRuns: number;
  model: string;
  judge?: string;
  prompt?: string;
};

export type Verdict = "PASS" | "FAIL" | "INCONCLUSIVE";

export type GateResult = {
  verdict: Verdict;
  // Why it failed or couldn't say, a line each.
  reasons: string[];
  warnings: string[];
};

// The exit code each verdict ends pnpm eval --gate with: the fleet tells a
// regression to revert from a check to run again.
export const EXIT_CODES: Record<Verdict, number> = {
  PASS: 0,
  FAIL: 1,
  INCONCLUSIVE: 2,
};

// A mean as the reasons and the report show it: 2 decimals, or as many more
// as a mean under the floor needs to show under it, as 0.6996 would round
// to 0.700.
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

export function summaryOf(result: TaskResult) {
  const { mean, spread } = stats(result.scores);
  return {
    mean,
    sd: spread,
    n: result.scores.length,
    margin: marginOf(spread, result.scores.length),
  };
}

// The verdict on the results, against the last recorded line of each task
// with the same subset.
export function gate(
  results: readonly TaskResult[],
  last: (task: TaskResult["task"], smoke: boolean) => ScoreLine | undefined,
  // Why a requested task gave no result, such as an error before it began:
  // a FAIL seen in another task still wins over it.
  missing: readonly string[] = [],
): GateResult {
  const failures: string[] = [];
  const unsure: string[] = [...missing];
  const warnings: string[] = [];
  for (const result of results) {
    const { mean, sd, n } = summaryOf(result);
    for (const { id, reason } of result.hardFailures) {
      failures.push(`${result.task}: ${id}: ${reason}`);
    }
    if (result.failedRuns > 0) {
      unsure.push(
        `${result.task}: ${result.failedRuns} ${result.failedRuns === 1 ? "run" : "runs"} failed, so the gate couldn't check ${result.failedRuns === 1 ? "it" : "them"}: run it again.`,
      );
    }
    // A task some of whose runs failed has a mean of what was left, which
    // says nothing about the floor or the drift: only its hard failures,
    // each seen, count.
    if (n === 0 || result.failedRuns > 0) continue;
    // Within float residue of the floor is at it: 20 scores of 0.7 have a
    // mean of 0.6999999999999997.
    if (mean < GATE_FLOOR - 1e-9) {
      failures.push(
        `${result.task}: the mean is ${shownMean(mean)}, under the floor of ${GATE_FLOOR}.`,
      );
    }
    const before = last(result.task, result.smoke);
    if (before && n >= 2 && before.scored >= 2) {
      // The noise in the gap between 2 means is both runs' standard errors
      // together, as the recorded run can differ in size and spread; with
      // neither run varying, there is no telling it.
      const error = Math.sqrt(sd ** 2 / n + before.sd ** 2 / before.scored);
      const noise = 1.96 * error;
      const drop = before.mean - mean;
      if (error > 1e-9 && drop > noise) {
        warnings.push(
          `${result.task}: the mean is ${mean.toFixed(2)}, ${drop.toFixed(2)} under the last recorded ${before.mean.toFixed(2)} (${before.commit}), past the ${noise.toFixed(2)} that is noise between the 2.`,
        );
      }
    }
  }
  return {
    verdict:
      failures.length > 0
        ? "FAIL"
        : unsure.length > 0
          ? "INCONCLUSIVE"
          : "PASS",
    reasons: [...failures, ...unsure],
    warnings,
  };
}

// The scoreboard's line for a task's run.
export function lineOf(
  result: TaskResult,
  at: string,
  commit: string,
): ScoreLine {
  const { mean, sd, n, margin } = summaryOf(result);
  return {
    at,
    commit,
    task: result.task,
    smoke: result.smoke,
    cases: result.cases,
    runs: result.runs,
    scored: n,
    mean,
    sd,
    margin,
    hardFailures: result.hardFailures.length,
    failedRuns: result.failedRuns,
    model: result.model,
    ...(result.judge ? { judge: result.judge } : {}),
    ...(result.prompt ? { prompt: result.prompt } : {}),
  };
}

// The Markdown a pull request's comment carries: a row per task, the
// warnings, then the verdict with its reasons, last.
export function reportOf(
  results: readonly TaskResult[],
  result: GateResult,
  commit: string,
  // What was asked for: the smoke subset or the full suite, and the --only
  // filter, as the results alone can't tell, as when no task could run.
  asked: { smoke: boolean; only?: string },
): string {
  const rows = results.map((entry) => {
    const { mean, n, margin } = summaryOf(entry);
    // The judge, and whether it graded its own answers, which the reader of
    // a comment needs as much as the terminal's.
    const models = entry.judge
      ? `${entry.model}, judged by ${entry.judge === entry.model ? "itself, so self-graded" : entry.judge}`
      : entry.model;
    return `| ${entry.task} | ${entry.cases} | ${n} | ${n === 0 ? "—" : shownMean(mean)} | ${margin === null ? "—" : `±${margin.toFixed(2)}`} | ${entry.hardFailures.length} | ${entry.failedRuns} | ${models} |`;
  });
  const subset = `${asked.smoke ? "smoke subset" : "full suite"}${asked.only === undefined ? "" : `, only ${asked.only}`}`;
  return [
    `## Evals on the ${subset} at ${commit}`,
    "",
    "| Task | Cases | Answers | Mean | Margin | Cases failing a check | Failed runs | Models |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
    "",
    ...(result.warnings.length > 0
      ? ["Warnings:", "", ...result.warnings.map((line) => `- ${line}`), ""]
      : []),
    `**${result.verdict}**`,
    ...(result.reasons.length > 0
      ? ["", ...result.reasons.map((line) => `- ${line}`)]
      : []),
    "",
  ].join("\n");
}

// The report of a run that couldn't set up, such as on a missing key: no
// verdict, and why, so a pull request's comment never goes missing.
export function setupReportOf(reason: string, commit: string): string {
  return [
    `## Evals at ${commit}`,
    "",
    "The run couldn't set up, so it gave no verdict.",
    "",
    "**INCONCLUSIVE**",
    "",
    `- ${reason}`,
    "",
  ].join("\n");
}
