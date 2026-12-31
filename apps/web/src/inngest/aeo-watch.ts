import { cron } from "inngest";
import { inngest } from "@/inngest/client";
import { aeoRequested } from "@/inngest/events";
import { askAndKeep, BUYER_QUESTIONS, claude, FORMS } from "@/lib/citations";

// The citation measurement every Monday at 09:00 UTC, and on aeo/requested
// (Day 38): each assistant asked each buyer question in both forms, a step
// each, so a retried run asks only what it hadn't, and each step returns
// its row's id and whether WorkBot was cited. pnpm aeo runs the same in a
// terminal.

const ASSISTANTS = [claude()];

export const aeoWatch = inngest.createFunction(
  {
    id: "aeo-watch",
    name: "Ask the answer engines the buyer questions",
    retries: 2,
    // One run at a time, so 2 runs never ask the same questions together.
    concurrency: { limit: 1 },
    triggers: [cron("0 9 * * 1"), aeoRequested],
  },
  async ({ step, runId }) => {
    const run = `aeo-watch-${runId}`;
    let cited = 0;
    let asked = 0;
    for (const assistant of ASSISTANTS) {
      for (const question of BUYER_QUESTIONS) {
        for (const form of FORMS) {
          const row = await step.run(
            `${assistant.name}-${question.slug}-${form}`,
            async () => {
              const kept = await askAndKeep(run, assistant, question, form);
              return {
                id: kept.id,
                ours: kept.ours,
                failed: kept.error !== null,
              };
            },
          );
          asked++;
          if (row.ours) cited++;
        }
      }
    }
    return { run, asked, cited };
  },
);
