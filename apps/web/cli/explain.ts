import { explain, type TraceEntry } from "../src/lib/explainer";
import { asOperator } from "../src/lib/acting";

// A terminal program's tools act as the operator, an admin (src/lib/acting.ts).
asOperator();

// The reply pipeline in the terminal: `pnpm explain "<question>"` prints each
// handoff and tool call as it happens, then the reply. It runs on the Claude
// Agent SDK, which signs in as Claude Code does on this machine, so it loads
// no model keys of its own.
//
//   pnpm explain "My refund hasn't reached my card after 4 days. Is something wrong?"

const interactive = process.stdout.isTTY;

function dim(line: string): string {
  return interactive ? `\x1b[2m${line}\x1b[22m` : line;
}

const MARKS: Record<TraceEntry["event"], string> = {
  handoff: "→",
  returned: "←",
  tool: "·",
  result: "✓",
  blocked: "✗",
};

function describe(entry: TraceEntry): string {
  return `${(entry.at / 1000).toFixed(1).padStart(5)}s  ${entry.agent.padEnd(12)} ${MARKS[entry.event]} ${entry.tool}  ${entry.detail}`;
}

const USAGE = 'Usage: pnpm explain "<question>"';

// The CLI's entry, as a function of its arguments so a test can call it. It
// returns the exit code.
export async function run(args: string[]): Promise<number> {
  if (args[0] === "--help" || args[0] === "-h") {
    console.log(USAGE);
    return 0;
  }
  if (args[0]?.startsWith("--")) {
    console.error(`Unknown option ${args[0]}\n${USAGE}`);
    return 1;
  }
  const question = args.join(" ").trim();
  if (!question) {
    console.error('Ask a customer\'s question: pnpm explain "<question>"');
    return 1;
  }

  const { approved, reply, turns, cost } = await explain(question, {
    trace: (entry) => console.log(dim(describe(entry))),
  });
  console.log(
    `\n${approved ? "Approved reply" : "Not approved, for a person to finish"}:\n\n${reply}\n`,
  );
  console.log(dim(`${turns} turns, $${cost.toFixed(4)}`));
  return 0;
}

// tsx runs this file as CommonJS, which has no top-level await; a test imports
// it as a module and starts nothing.
if (typeof require !== "undefined" && require.main === module) {
  run(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      console.error(
        `Error: ${error instanceof Error ? error.message : String(error)}`,
      );
      process.exitCode = 1;
    });
}
