import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { actionLabel, browse, chromeBrowser } from "../src/lib/browser-agent";
import { chatModel } from "../src/lib/chat";

// `pnpm browse --start <url> "<task>" [--steps n]`: a browser agent on the
// provider's small model, in the Chrome installed on this machine, kept to
// the start site and public addresses. It prints each action with its
// reason, then the result. The start is a URL, or a file path read from
// apps/web, such as src/lib/fixtures/legacy-portal.html.

const USAGE = 'Usage: pnpm browse --start <url> "<task>" [--steps n]';

function parse(args: string[]): {
  start: string;
  task: string;
  steps: number;
} {
  let start: string | undefined;
  let task: string | undefined;
  let steps = 15;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--start") {
      start = args[++index];
    } else if (arg === "--steps") {
      steps = Number(args[++index]);
      if (!Number.isInteger(steps) || steps < 1 || steps > 40) {
        throw new Error(`--steps takes a whole number from 1 to 40. ${USAGE}`);
      }
    } else if (!task && !arg.startsWith("--")) {
      task = arg;
    } else {
      throw new Error(`Unexpected "${arg}". ${USAGE}`);
    }
  }
  if (!start || !task) throw new Error(USAGE);
  // A URL has a scheme; anything else is a path to a file.
  const url = /^[a-z][a-z\d+.-]*:/i.test(start)
    ? start
    : pathToFileURL(resolve(start)).href;
  return { start: url, task, steps };
}

async function main(): Promise<void> {
  const { start, task, steps } = parse(process.argv.slice(2));
  const browser = await chromeBrowser(start);
  try {
    const result = await browse(
      task,
      start,
      chatModel({ size: "small" }),
      browser,
      {
        maxSteps: steps,
        on: (step, action, outcome) => {
          const failed = outcome && outcome !== "ok" ? ` → ${outcome}` : "";
          console.log(
            `${step}. ${actionLabel(action)} (${action.why})${failed}`,
          );
        },
      },
    );
    const tokens = result.usage.inputTokens + result.usage.outputTokens;
    const ending = {
      done: `Done in ${result.steps.length} steps: ${result.text}`,
      gave_up: `Gave up after ${result.steps.length} steps: ${result.text}`,
      stopped: `${result.text}.`,
    }[result.outcome];
    console.log(`\n${ending}\n${tokens.toLocaleString("en-US")} tokens.`);
    if (result.outcome !== "done") process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

// tsx runs this file as CommonJS, which has no top-level await.
main().catch((error: unknown) => {
  console.error(
    `Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
