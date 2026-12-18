import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import {
  anthropic,
  openai,
  type Price,
  type Provider,
  type ProviderName,
} from "../src/lib/providers";
import { Session } from "../src/lib/session";
import { SYSTEM_PROMPT } from "../src/lib/system-prompt";
import { type ToolCall, workbotTools } from "../src/lib/tools";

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

const session = new Session({
  provider: available[flags.provider],
  model: flags.model,
  system: SYSTEM_PROMPT,
  settings: {
    maxTokens,
    effort: flags.effort,
    temperature,
    tools: workbotTools(),
  },
});

// The prompts are for a person at a terminal. Piped input gets the replies
// and the command output only.
const interactive = Boolean(process.stdin.isTTY);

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

function reportCost(): void {
  const cost = session.cost();
  console.log(
    `${session.turns.length} ${session.turns.length === 1 ? "turn" : "turns"}: ${cost.inputTokens.toLocaleString("en-US")} input and ${cost.outputTokens.toLocaleString("en-US")} output tokens, ${formatDollars(cost.dollars)}.`,
  );
  if (cost.unpriced.length > 0) {
    console.log(
      `Not counted in the dollars: ${cost.unpriced.join(", ")}, not on WorkBot's price list.`,
    );
  }
}

// Runs a command, and answers false when it is /exit.
function command(line: string): boolean {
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

// Each tool call gets its own line, dimmed in a terminal, with its input,
// and with the error when it failed.
function describeCall(call: ToolCall): string {
  const line = `${call.failed ? "✗" : "→"} ${call.name} ${JSON.stringify(call.input)}${call.failed ? `: ${call.result}` : ""}`;
  return interactive ? `\x1b[2m${line}\x1b[22m` : line;
}

async function ask(text: string): Promise<void> {
  if (interactive) process.stdout.write("\nworkbot › ");
  // Whether the last thing written ended a line, so a tool call's line
  // never starts in the middle of the reply.
  let atLineStart = !interactive;
  const write = (chunk: string) => {
    process.stdout.write(chunk);
    if (chunk) atLineStart = chunk.endsWith("\n");
  };
  try {
    await session.send(text, {
      text: write,
      tool: (call) =>
        write(`${atLineStart ? "" : "\n"}${describeCall(call)}\n`),
    });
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
  const prompt = () => {
    if (!interactive) return;
    process.stdout.write("\n");
    lines.prompt();
  };
  prompt();
  for await (const line of lines) {
    const text = line.trim();
    if (text.startsWith("/")) {
      if (!command(text)) break;
    } else if (text) {
      await ask(text);
    }
    prompt();
  }
  lines.close();
}

// tsx runs this file as CommonJS, which has no top-level await.
chat().catch((error: unknown) => fail(errorMessage(error)));
