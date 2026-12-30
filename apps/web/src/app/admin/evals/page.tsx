import { Guarded } from "@/lib/guard";
import type { Metadata } from "next";
import { Suspense } from "react";
import { EvalScoreboard } from "@/components/organisms/eval-scoreboard";
import { FailoversTable } from "@/components/organisms/failovers-table";
import { FleetNumbers } from "@/components/organisms/fleet-numbers";
import { FrameworkComparison } from "@/components/organisms/framework-comparison";
import { readEvalBoard } from "@/lib/eval-board";
import { failovers } from "@/lib/tracing";

export const metadata: Metadata = { title: "Evals" };

// The window the failovers cover, in hours.
const HOURS = 24;

// The evals' scoreboard, the day's failovers, the framework comparison and
// the fleet's numbers. The files change only with a commit, so they
// prerender with the page; the failovers come from the traces, so they
// render at request time.
async function EvalsPage() {
  const board = await readEvalBoard();
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Evals</h1>
        <p className="text-sm text-muted-foreground">
          Every recorded run of the evals by task, with its mean and 95% margin,
          the calls the routes handed on today, Day 23&apos;s framework
          comparison and the fleet&apos;s numbers.
        </p>
      </div>
      {board.problems.length > 0 ? (
        <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
          {board.problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
      <section aria-labelledby="scoreboard" className="flex flex-col gap-3">
        <h2 id="scoreboard" className="font-medium">
          Scoreboard
        </h2>
        <EvalScoreboard lines={board.lines} />
      </section>
      <section aria-labelledby="failovers" className="flex flex-col gap-3">
        <h2 id="failovers" className="font-medium">
          Failovers, last {HOURS} hours
        </h2>
        <Suspense
          fallback={
            <p className="text-muted-foreground">Loading the failovers…</p>
          }
        >
          <Failovers />
        </Suspense>
      </section>
      {board.frameworks ? (
        <section aria-labelledby="frameworks" className="flex flex-col gap-3">
          <h2 id="frameworks" className="font-medium">
            The research agent on 3 frameworks (Day 23)
          </h2>
          <FrameworkComparison table={board.frameworks} />
        </section>
      ) : null}
      {board.fleet ? (
        <section aria-labelledby="fleet" className="flex flex-col gap-3">
          <h2 id="fleet" className="font-medium">
            The fleet (Day 22)
          </h2>
          <FleetNumbers numbers={board.fleet} />
        </section>
      ) : null}
    </>
  );
}

async function Failovers() {
  const { failovers: list, more } = await failovers(HOURS);
  return <FailoversTable failovers={list} more={more} />;
}

// Only for a viewer or above, signed in (src/lib/guard.tsx).
export default function GuardedEvalsPage() {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted-foreground">
          Checking who is signed in…
        </p>
      }
    >
      <Guarded role="viewer" path="/admin/evals">
        <EvalsPage />
      </Guarded>
    </Suspense>
  );
}
