import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import {
  actionLabel,
  browse,
  chromeBrowser,
  type ConfirmWrite,
} from "../src/lib/browser-agent";
import { modelFor } from "../src/lib/routing";
import { asOperator } from "../src/lib/acting";

// A terminal program's tools act as the operator, an admin (src/lib/acting.ts).
asOperator();

// `pnpm browse --start <url> "<task>" [--steps n] [--allow-writes]`: a
// browser agent on the provider's small model, in the Chrome installed on
// this machine, kept to the start site and public addresses. It prints each
// action with its reason, then the result. The start is a URL, or a file path
// read from apps/web, such as src/lib/fixtures/legacy-portal.html.
//
// The browser only reads. With --allow-writes, a request that could change
// something, such as a form's POST, waits for a yes here before it is sent.

const USAGE =
  'Usage: pnpm browse --start <url> "<task>" [--steps n] [--allow-writes]';

// The value after a flag, which is missing when the next argument is another flag.
function valueOf(args: string[], index: number, flag: string, what: string) {
  const value = args[index];
  if (value === undefined || value.startsWith("--")) {
    throw new Error(`${flag} takes ${what}. ${USAGE}`);
  }
  return value;
}

function parse(args: string[]):
  | {
      start: string;
      task: string;
      steps: number;
      writes: boolean;
    }
  | undefined {
  let start: string | undefined;
  let task: string | undefined;
  let steps = 15;
  let writes = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--help") {
      return undefined;
    } else if (arg === "--start") {
      start = valueOf(args, ++index, "--start", "a URL or a file path");
    } else if (arg === "--steps") {
      steps = Number(
        valueOf(args, ++index, "--steps", "a whole number from 1 to 40"),
      );
      if (!Number.isInteger(steps) || steps < 1 || steps > 40) {
        throw new Error(`--steps takes a whole number from 1 to 40. ${USAGE}`);
      }
    } else if (arg === "--allow-writes") {
      writes = true;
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
  return { start: url, task, steps, writes };
}

// Asks before each write, one question at a time.
function askBeforeWrites(): { confirm: ConfirmWrite; close(): void } {
  const terminal = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  let queue: Promise<boolean> = Promise.resolve(false);
  const confirm: ConfirmWrite = (method, url) => {
    queue = queue.then(async () => {
      const answer = await terminal.question(
        `The page wants to send ${method} ${url}. Allow it? [y/N] `,
      );
      return /^y(es)?$/i.test(answer.trim());
    });
    return queue;
  };
  return { confirm, close: () => terminal.close() };
}

async function main(): Promise<void> {
  const parsed = parse(process.argv.slice(2));
  if (!parsed) {
    console.log(USAGE);
    return;
  }
  const { start, task, steps, writes } = parsed;
  const asker = writes ? askBeforeWrites() : undefined;
  try {
    const browser = await chromeBrowser(start, {
      confirmWrite: asker?.confirm,
    });
    try {
      const result = await browse(task, start, modelFor("read"), browser, {
        maxSteps: steps,
        on: {
          step: (step, action, outcome) => {
            const failed = outcome && outcome !== "ok" ? ` → ${outcome}` : "";
            console.log(
              `${step}. ${actionLabel(action)} (${action.why})${failed}`,
            );
          },
        },
      });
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
  } finally {
    // An open prompt would keep the process waiting on the terminal.
    asker?.close();
  }
}

// tsx runs this file as CommonJS, which has no top-level await.
main().catch((error: unknown) => {
  console.error(
    `Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
