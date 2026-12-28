import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { EvalScoreboard } from "@/components/organisms/eval-scoreboard";
import type { ScoreLine } from "@/lib/eval-model";

const line = (overrides: Partial<ScoreLine>): ScoreLine => ({
  at: "2026-12-28T18:00:00.000Z",
  commit: "abc1234",
  task: "chat",
  smoke: true,
  cases: 10,
  runs: 2,
  scored: 20,
  mean: 0.9,
  sd: 0.15,
  margin: 0.066,
  hardFailures: 0,
  failedRuns: 0,
  model: "claude-haiku-5-5",
  judge: "claude-opus-5-5",
  ...overrides,
});

test("shows each task and subset's latest mean, margin and line, then every run", () => {
  const html = renderToStaticMarkup(
    <EvalScoreboard
      lines={[
        line({ task: "triage", mean: 1, margin: null, judge: undefined }),
        line({ mean: 0.9 }),
        line({ smoke: false, cases: 35, mean: 0.88, margin: 0.05 }),
        line({ at: "2026-12-28T19:00:00.000Z", mean: 0.94, commit: "def5678" }),
      ]}
    />,
  );

  // chat's smoke subset: the latest of its 2 runs, and both on its line.
  expect(html).toMatch(
    />chat<[\s\S]*?>smoke subset<[\s\S]*?>0\.94<[\s\S]*?>±0\.07</,
  );
  expect(html).toContain('aria-label="chat, smoke subset: 0.90, 0.94"');
  expect(html).toMatch(/>full suite<[\s\S]*?>0\.88<[\s\S]*?>±0\.05</);
  expect(html).toMatch(/>triage<[\s\S]*?>1\.00<[\s\S]*?>—</);
  // Every run, the latest first.
  expect(html.indexOf("def5678")).toBeLessThan(html.indexOf("abc1234"));
  expect(html).toContain("judged by claude-opus-5-5");
});

test("shows a mean under the gate's floor under it, however close", () => {
  // 0.699 fails the gate, so it can't read 0.70 anywhere on the page.
  const html = renderToStaticMarkup(
    <EvalScoreboard lines={[line({ mean: 0.699 })]} />,
  );
  expect(html).not.toContain("0.70");
  expect(html).toMatch(/>smoke subset<[\s\S]*?>0\.699</);
  expect(html).toContain('aria-label="chat, smoke subset: 0.699"');
  expect(html).toMatch(/>0\.699 ±0\.07</);
});

test("says how to record a run when there is none", () => {
  const html = renderToStaticMarkup(<EvalScoreboard lines={[]} />);
  expect(html).toContain("No recorded runs yet");
  expect(html).toContain("pnpm eval --record");
});
