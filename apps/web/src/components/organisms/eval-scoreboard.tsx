import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/atoms/table";
import { FiledAt } from "@/components/molecules/filed-at";
import { Sparkline } from "@/components/molecules/sparkline";
import { type ScoreLine, shownMean } from "@/lib/eval-model";

// How many of a task's last runs its line draws.
const SPARK = 10;

const TASKS = ["chat", "extract", "triage"] as const;

function margin(line: ScoreLine): string {
  return line.margin === null ? "—" : `±${line.margin.toFixed(2)}`;
}

// The evals' recorded runs: a row per task and subset with its latest mean,
// its 95% margin and a line of its last runs, then every run, the latest
// first. A smoke run and a full one don't compare, so they keep apart.
export function EvalScoreboard({ lines }: { lines: readonly ScoreLine[] }) {
  if (lines.length === 0) {
    return (
      <div className="flex flex-col items-start gap-2 rounded-xl border border-dashed p-8">
        <p className="font-medium">No recorded runs yet</p>
        <p className="text-sm text-muted-foreground">
          pnpm eval --record adds a line per task to
          content/eval/scoreboard.jsonl, and the nightly run commits one.
        </p>
      </div>
    );
  }
  const series = TASKS.flatMap((task) =>
    [false, true].flatMap((smoke) => {
      // Only a complete run is a point on the line: one with failed runs
      // measured part of its set.
      const runs = lines.filter(
        (line) =>
          line.task === task &&
          line.smoke === smoke &&
          line.scored > 0 &&
          line.failedRuns === 0,
      );
      return runs.length > 0 ? [{ task, smoke, runs }] : [];
    }),
  );
  return (
    <div className="flex flex-col gap-6">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Task</TableHead>
            <TableHead>Subset</TableHead>
            <TableHead className="text-right">Latest mean</TableHead>
            <TableHead className="text-right">Margin</TableHead>
            <TableHead>Last runs</TableHead>
            <TableHead className="text-right">Runs</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {series.map(({ task, smoke, runs }) => {
            const latest = runs[runs.length - 1];
            return (
              <TableRow key={`${task}-${smoke}`}>
                <TableCell className="font-medium">{task}</TableCell>
                <TableCell>{smoke ? "smoke subset" : "full suite"}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {shownMean(latest.mean)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {margin(latest)}
                </TableCell>
                <TableCell>
                  <Sparkline
                    values={runs.slice(-SPARK).map((line) => line.mean)}
                    label={`${task}, ${smoke ? "smoke subset" : "full suite"}`}
                    format={shownMean}
                  />
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {runs.length}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Recorded (UTC)</TableHead>
            <TableHead>Run</TableHead>
            <TableHead className="text-right">Mean</TableHead>
            <TableHead className="text-right">Cases failing a check</TableHead>
            <TableHead>Models</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...lines].reverse().map((line) => (
            <TableRow key={`${line.at}-${line.task}-${line.smoke}`}>
              <TableCell>
                <FiledAt createdAt={line.at} />
              </TableCell>
              <TableCell>
                <span className="font-medium">{line.task}</span>{" "}
                <span className="text-muted-foreground">
                  {line.smoke ? "smoke" : "full"}, {line.cases} cases ×{" "}
                  {line.runs}, at {line.commit}
                </span>
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {shownMean(line.mean)} {margin(line)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {line.hardFailures}
                {line.failedRuns > 0 ? ` (${line.failedRuns} failed runs)` : ""}
              </TableCell>
              <TableCell className="text-muted-foreground">
                {line.model}
                {line.judge ? `, judged by ${line.judge}` : ""}
                {line.prompt ? `, on ${line.prompt}` : ""}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
