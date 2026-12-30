import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import {
  anthropic,
  costOf,
  openai,
  type Price,
  priceOf,
  priceOfModel,
  type Provider,
  type ProviderName,
  type Usage,
} from "../src/lib/providers";
import { aiModel } from "../src/lib/routing";
import { closeDatabase } from "../src/lib/db";
import { type Entry, investigate } from "../src/lib/investigate";
import { research } from "../src/lib/research";
import { Session } from "../src/lib/session";
import { SYSTEM_PROMPT } from "../src/lib/system-prompt";
import { oneAtATime, visible } from "../src/lib/ticket-tools";
import { type ToolCall } from "../src/lib/tool";
import { employeeTools } from "../src/lib/tools";
import { TENANTS } from "../src/lib/trace-model";
import { recordTrace, withTrace } from "../src/lib/tracing";
import { asOperator } from "../src/lib/acting";

// A terminal program's tools act as the operator, an admin (src/lib/acting.ts).
asOperator();

// WorkBot's conversation core in the terminal: `pnpm chat`, which loads the
// model keys from apps/web/.env.local. A thin loop around a Session, which
// holds the conversation and what it cost.
//
//   pnpm chat --provider openai --model gpt-5.4-mini --effort low
//   printf 'Who approves refunds?\n/cost\n/exit\n' | pnpm chat

const HELP = `Commands:
  /model                       list the models and their prices
  /model <provider> [model]    switch models, keeping the conversation
  /system [text]               show the system prompt, or replace it
  /research <question>         answer from the company's policies, with citations
  /investigate <question>      the research analyst answers a ticket's question, with sources
  /cost                        the tokens and dollars spent so far
  /help                        this list
  /exit                        leave (Ctrl-D works too)`;

// One instance per provider, so switching back keeps its client.
const available: Record<ProviderName, Provider> = {
  anthropic: anthropic(),
  openai: openai(),
};

function isProviderName(name: string | undefined): name is ProviderName {
  return name === "anthropic" || name === "openai";
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const { values: flags } = parseArgs({
  options: {
    provider: { type: "string", default: "anthropic" },
    model: { type: "string" },
    effort: { type: "string" },
    temperature: { type: "string" },
    "max-tokens": { type: "string", default: "16000" },
  },
});

if (!isProviderName(flags.provider)) {
  fail(`--provider is anthropic or openai, not "${flags.provider}".`);
}
const temperature =
  flags.temperature === undefined ? undefined : Number(flags.temperature);
if (
  temperature !== undefined &&
  !(Number.isFinite(temperature) && temperature >= 0 && temperature <= 1)
) {
  fail(`--temperature is a number from 0 to 1, not "${flags.temperature}".`);
}
const maxTokens = Number(flags["max-tokens"]);
if (!Number.isInteger(maxTokens) || maxTokens < 1) {
  fail(`--max-tokens is a whole number above 0, not "${flags["max-tokens"]}".`);
}

// The traces being written, which the chat waits for before it closes the
// database and exits.
const tracing = new Set<Promise<void>>();

const session = new Session({
  provider: available[flags.provider],
  model: flags.model,
  system: SYSTEM_PROMPT,
  settings: {
    maxTokens,
    effort: flags.effort,
    temperature,
    // The ticket tools' writes ask here first (confirmWrite, below).
    tools: employeeTools(undefined, {
      confirm: (question) => confirmWrite(question),
    }),
  },
  // Each billed request lands in the traces under terminal, beside the web
  // chat's, and /admin/traces shows it.
  trace: (call) => {
    const writing = recordTrace({ tenant: TENANTS.terminal, ...call });
    tracing.add(writing);
    void writing.finally(() => tracing.delete(writing));
  },
});

// The prompts are for a person at a terminal. Piped input gets the replies
// and the command output only.
const interactive = Boolean(process.stdin.isTTY);

// Asks the person before a write outside WorkBot, such as a ticket, on the
// chat's own input: readline hands the answer to the question rather than
// to the chat, so a "y" is never read as a message. Only at a terminal, in
// and out: piped input shows no question, so a "y" in it would approve a
// write no one saw, and nothing is written. Until the chat starts, nothing is
// written either.
let confirmWrite: (question: string) => Promise<boolean> = async () => false;

// While a write's question waits, the tools that run beside it in the same
// turn hold their lines here, printed after the answer, so the cursor stays
// on the question and the person answers the write it shows.
let asking = false;
const held: string[] = [];

// Whether the last thing the chat wrote ended a line: readline clears the
// line it draws a question on, so a reply streamed up to a write's
// question, without a line break, would vanish under it.
let lineEnded = true;

function formatPrice(price: Price | undefined): string {
  if (!price) return "no published price";
  const rate = `$${price.input} in, $${price.output} out per million tokens`;
  return price.longPrompt
    ? `${rate} (more above ${price.longPrompt.above.toLocaleString("en-US")} prompt tokens)`
    : rate;
}

function formatDollars(dollars: number): string {
  return dollars >= 0.01 || dollars === 0
    ? `$${dollars.toFixed(2)}`
    : `$${dollars.toPrecision(2)}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function listModels(): void {
  for (const provider of Object.values(available)) {
    for (const model of provider.models) {
      const current =
        provider === session.provider && model.id === session.model;
      console.log(
        `${current ? "*" : " "} ${provider.name.padEnd(9)} ${model.id.padEnd(18)} ${formatPrice(model.price)}`,
      );
    }
  }
}

function switchModel(name: string | undefined, model: string | undefined) {
  if (!isProviderName(name)) {
    console.error(`/model takes anthropic or openai, not "${name}".`);
    return;
  }
  const provider = available[name];
  session.use(provider, model);
  const priced = provider.models.some((entry) => entry.id === session.model);
  console.log(
    `Now on ${provider.name} ${session.model}. The conversation continues.` +
      (priced ? "" : ` It isn't on WorkBot's price list, so /cost names it.`),
  );
}

function describeUsage(usage: Usage[], dollars: number): string {
  const input = usage.reduce((sum, request) => sum + request.inputTokens, 0);
  const output = usage.reduce((sum, request) => sum + request.outputTokens, 0);
  return `${usage.length} model ${usage.length === 1 ? "call" : "calls"}: ${input.toLocaleString("en-US")} input and ${output.toLocaleString("en-US")} output tokens, ${formatDollars(dollars)}`;
}

// One line per model call, whether a chat turn's round or a research step.
function reportCost(): void {
  const cost = session.cost();
  console.log(
    `${describeUsage(
      session.turns.flatMap((turn) => turn.usage),
      cost.dollars,
    )}.`,
  );
  if (cost.unpriced.length > 0) {
    console.log(
      `Not counted in the dollars: ${cost.unpriced.join(", ")}, not on WorkBot's price list.`,
    );
  }
}

// Runs a command, and answers false when it is /exit.
async function command(line: string): Promise<boolean> {
  const [name, ...args] = line.split(/\s+/);
  switch (name) {
    case "/model":
      if (args.length === 0) listModels();
      else switchModel(args[0], args[1]);
      return true;
    case "/system": {
      const text = line.slice(name.length).trim();
      if (text) {
        session.system = text;
        console.log("The system prompt is replaced from the next turn.");
      } else {
        console.log(session.system);
      }
      return true;
    }
    case "/investigate": {
      const question = line.slice(name.length).trim();
      if (question) await runInvestigation(question);
      else
        console.error(
          "Give /investigate a question, such as /investigate Can a support agent approve a $250 refund alone?",
        );
      return true;
    }
    case "/research": {
      const question = line.slice(name.length).trim();
      if (question) await runResearch(question);
      else
        console.error(
          "Ask /research a question, such as /research Who approves a refund?",
        );
      return true;
    }
    case "/cost":
      reportCost();
      return true;
    case "/help":
      console.log(HELP);
      return true;
    case "/exit":
      return false;
    default:
      console.error(`${name} isn't a command. /help lists them.`);
      return true;
  }
}

// Dimmed in a terminal, so tool calls and research steps stand apart from
// the answer.
function dim(line: string): string {
  return interactive ? `\x1b[2m${line}\x1b[22m` : line;
}

// The longest a tool call's input is shown, so a report passed to
// write_report doesn't appear twice.
const MAX_INPUT_SHOWN = 160;

// Each tool call gets its own line, with its input, and with the error when
// it failed.
// The tools that write outside WorkBot: their result is the person's to
// keep whatever the model does next, as a model call that fails after them
// ends the turn without a reply, and it holds the link, or the key to call
// again with.
const WRITE_TOOLS = new Set(["file_ticket", "comment_on_ticket"]);

function describeCall(call: ToolCall): string {
  const input = JSON.stringify(call.input);
  const line = dim(
    `${call.failed ? "✗" : "→"} ${call.name} ${input.length > MAX_INPUT_SHOWN ? `${input.slice(0, MAX_INPUT_SHOWN)}…` : input}${call.failed ? `: ${call.result}` : ""}`,
  );
  // With its control characters written out, as a dry run's holds the
  // model's text, which could move the cursor or hide a line.
  return !call.failed && WRITE_TOOLS.has(call.name)
    ? `${line}\n${dim(`  ${visible(call.result)}`)}`
    : line;
}

// Runs the research chain: each step on its own line, then the answer as it
// is written, the source list and what the chain used. Its calls count in
// /cost, and a finished answer joins the conversation, so the next turn can
// follow up; a failed run leaves the conversation as it was.
async function runResearch(question: string): Promise<void> {
  const spent: Usage[] = [];
  let dollars = 0;
  let atLineStart = true;
  const write = (chunk: string) => {
    process.stdout.write(chunk);
    if (chunk) {
      atLineStart = chunk.endsWith("\n");
      lineEnded = atLineStart;
    }
  };
  try {
    const { answer } = await research(question, session.provider, {
      step: (message) =>
        write(`${atLineStart ? "" : "\n"}${dim(`… ${message}`)}\n`),
      text: write,
      spend: (model, usage, error) => {
        if (error === undefined) {
          session.record(usage, model, { name: "research" });
        } else {
          session.recordFailure(error, model, { name: "research" });
        }
        spent.push(...usage);
        // A step routed to another provider's model is priced from its list.
        const price = priceOf(session.provider, model) ?? priceOfModel(model);
        if (price) {
          dollars += usage.reduce(
            (sum, request) => sum + costOf(price, request),
            0,
          );
        }
      },
    });
    session.remember(question, answer);
    write(`\n${dim(`Research: ${describeUsage(spent, dollars)}.`)}\n`);
  } catch (error) {
    write(atLineStart ? "" : "\n");
    console.error(`Error: ${errorMessage(error)}`);
    if (spent.length > 0)
      console.error(dim(`Research: ${describeUsage(spent, dollars)}.`));
  }
}

// A log entry's text on one line, cut to `limit` characters: a
// specialist's answer can run to paragraphs, and the report follows anyway.
function oneLine(text: string, limit: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > limit ? `${line.slice(0, limit)}…` : line;
}

const MAX_THOUGHT_SHOWN = 200;

// One line per entry of the analyst's log: the clock, then · for a thought,
// ⚙ for a tool call, with ✗ and the error when it failed, or ✓ for the
// finish, with its steps and dollars.
function describeEntry(entry: Entry): string {
  const who = new Date(entry.at).toLocaleTimeString("en-GB");
  switch (entry.kind) {
    case "thought":
      return `${who} · ${oneLine(entry.text, MAX_THOUGHT_SHOWN)}`;
    case "tool":
      return `${who} ⚙ ${entry.name} ${oneLine(JSON.stringify(entry.input), MAX_INPUT_SHOWN)}${entry.failed ? ` ✗ ${oneLine(entry.result, MAX_THOUGHT_SHOWN)}` : ""}`;
    case "done":
      return `${who} ✓ ${entry.outcome === "answered" ? "answered" : `stopped by its ${entry.outcome} limit`} in ${entry.steps} ${entry.steps === 1 ? "step" : "steps"}, ${formatDollars(entry.dollars)}`;
  }
}

// Runs the research analyst on the session's model: each entry of its log on
// its own line as it happens, then the report, what the run used and what it
// cost. Its model calls count in /cost, and the report joins the
// conversation, so the next turn can follow up.
async function runInvestigation(question: string): Promise<void> {
  const spent: Usage[] = [];
  let dollars = 0;
  try {
    // The analyst runs on the model the session is on, as /model chose, the
    // browser agent's calls included. They are traced, so the session counts
    // them in /cost only.
    const { report, stopped, findings, total } = await withTrace(
      { tenant: TENANTS.terminal, name: "investigate" },
      () =>
        investigate(question, aiModel(session.provider.name, session.model), {
          on: {
            log: (entry) => console.log(dim(describeEntry(entry))),
            spend: (usage, model) => {
              session.record([usage], model, { traced: true });
              spent.push(usage);
              dollars += costOf(model, usage);
            },
          },
        }),
    );
    console.log(`\n${report}`);
    session.remember(question, report);
    console.log(
      dim(
        `\nInvestigation: ${findings.length} ${findings.length === 1 ? "finding" : "findings"}, ended ${stopped === "answered" ? "with the report" : `by the ${stopped} limit`}; ${describeUsage(spent, dollars)}.`,
      ),
    );
    console.log(dim(`Cost: ${formatDollars(total)}.`));
  } catch (error) {
    console.error(`Error: ${errorMessage(error)}`);
    if (spent.length > 0)
      console.error(dim(`Investigation: ${describeUsage(spent, dollars)}.`));
  }
}

async function ask(text: string): Promise<void> {
  if (interactive) {
    process.stdout.write("\nworkbot › ");
    lineEnded = false;
  }
  // Whether the last thing written ended a line, so a tool call's line
  // never starts in the middle of the reply.
  let atLineStart = !interactive;
  const write = (chunk: string) => {
    process.stdout.write(chunk);
    if (chunk) {
      atLineStart = chunk.endsWith("\n");
      lineEnded = atLineStart;
    }
  };
  try {
    // Under the terminal's own tenant, so what its tools cache, such as
    // read_url's pages (src/lib/cache.ts), is kept apart from the web's.
    // The Session traces its own calls, so none is recorded twice.
    await withTrace({ tenant: TENANTS.terminal, name: "chat" }, () =>
      session.send(text, {
        text: write,
        tool: (call) => {
          if (asking) held.push(`${describeCall(call)}\n`);
          else write(`${atLineStart ? "" : "\n"}${describeCall(call)}\n`);
        },
      }),
    );
    write("\n");
  } catch (error) {
    write("\n");
    console.error(`Error: ${errorMessage(error)}`);
  }
}

// The loop awaits each reply before it reads the next line, so WorkBot
// answers in order, typed or piped.
async function chat(): Promise<void> {
  if (interactive) {
    console.log(
      `WorkBot on ${session.provider.name} ${session.model}. /help lists the commands.`,
    );
  }
  // In a terminal, readline echoes what is typed and draws the prompt, so
  // line editing redraws it. Piped input gets neither.
  const lines = createInterface({
    input: process.stdin,
    ...(interactive && { output: process.stdout }),
    terminal: interactive,
  });
  lines.setPrompt("you › ");
  // The question, with the text it would publish, goes to the output, so
  // it is asked only when that is a terminal too: an output sent to a file
  // would ask for a yes to a text no one saw.
  if (interactive && process.stdout.isTTY) {
    confirmWrite = oneAtATime(async (question) => {
      // Text typed while the model worked stays in readline's line, which
      // the question would take as its answer, so a "y" typed before the
      // question showed would approve it: the line is cleared first, with
      // Ctrl-E and Ctrl-U, so only an answer typed after counts. Only when
      // there is text, as the clearing redraws the prompt.
      if (lines.line) {
        lines.write(null, { ctrl: true, name: "e" });
        lines.write(null, { ctrl: true, name: "u" });
      }
      if (!lineEnded) {
        process.stdout.write("\n");
        lineEnded = true;
      }
      asking = true;
      // Ctrl-D closes the input without answering the question, which would
      // wait for ever: closing is a no.
      const closed = new AbortController();
      const abort = () => closed.abort();
      lines.once("close", abort);
      try {
        const answer = await lines.question(`\n${question} [y/N] `, {
          signal: closed.signal,
        });
        return /^y(es)?$/i.test(answer.trim());
      } catch {
        return false;
      } finally {
        lines.off("close", abort);
        asking = false;
        for (const line of held.splice(0)) process.stdout.write(line);
      }
    });
  }
  // Input closed during a turn, as by Ctrl-D at a write's question, ends
  // the chat once the turn does, with no prompt drawn on a closed input.
  let open = true;
  lines.once("close", () => {
    open = false;
  });
  const prompt = () => {
    if (!interactive || !open) return;
    process.stdout.write("\n");
    lines.prompt();
  };
  prompt();
  for await (const line of lines) {
    const text = line.trim();
    if (text.startsWith("/")) {
      if (!(await command(text))) break;
    } else if (text) {
      await ask(text);
    }
    prompt();
  }
  lines.close();
  await Promise.all(tracing);
  await closeDatabase();
}

// tsx runs this file as CommonJS, which has no top-level await.
chat().catch((error: unknown) => fail(errorMessage(error)));
