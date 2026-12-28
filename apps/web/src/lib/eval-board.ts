import { readFile } from "node:fs/promises";
import path from "node:path";
import { cacheLife } from "next/cache";
import {
  type FleetNumbers,
  fleetNumbers,
  parseScoreboard,
  type ScoreLine,
  type Table,
  tableOf,
} from "@/lib/eval-model";

// What /admin/evals shows from files: the scoreboard's recorded runs
// (content/eval/scoreboard.jsonl), the fleet's numbers
// (content/eval/fleet.json) and Day 23's framework comparison
// (docs/frameworks.md). They change only with a commit, so they are cached
// files read at build time. A file that is missing or doesn't parse is
// named in problems, and its part of the page says so.

export type EvalBoard = {
  lines: ScoreLine[];
  fleet?: FleetNumbers;
  frameworks?: Table;
  problems: string[];
};

const ROOT = process.cwd();

async function text(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export async function readEvalBoard(): Promise<EvalBoard> {
  "use cache";
  cacheLife("max");
  const problems: string[] = [];
  let lines: ScoreLine[] = [];
  try {
    lines = parseScoreboard(
      (await text(path.join(ROOT, "content", "eval", "scoreboard.jsonl"))) ??
        "",
    );
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
  }

  let fleet: FleetNumbers | undefined;
  const fleetText = await text(
    path.join(ROOT, "content", "eval", "fleet.json"),
  );
  if (fleetText === undefined) {
    problems.push(
      "There is no content/eval/fleet.json: node scripts/fleet.mjs report --json writes it.",
    );
  } else {
    // A file cut short is a message on the page, not a failed build.
    let json: unknown;
    try {
      json = JSON.parse(fleetText);
    } catch {
      json = undefined;
    }
    const parsed = fleetNumbers.safeParse(json);
    if (parsed.success) fleet = parsed.data;
    else problems.push("content/eval/fleet.json isn't in the fleet's shape.");
  }

  // The doc sits at the repository's root, 2 levels above the app.
  const doc = await text(path.join(ROOT, "..", "..", "docs", "frameworks.md"));
  const frameworks = doc
    ? tableOf(doc, ["Framework", "Seconds a run"])
    : undefined;
  if (!frameworks) {
    problems.push("docs/frameworks.md has no table of totals by framework.");
  }

  return { lines, fleet, frameworks, problems };
}
