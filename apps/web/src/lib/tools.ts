import { z } from "zod";
import { calculate } from "@/lib/calculator";
import { config } from "@/lib/config";
import { saveNote } from "@/lib/notes";
import { readPage, searchWeb } from "@/lib/web";

// A tool is a function in WorkBot that the model can ask to run. The model
// picks a tool from its name and description, so each description says when
// to call it, not only what it does. The registry holds the description and
// the input schema next to the code that runs the tool, and each provider
// maps the schema into its own API format.
//
// No tool today changes anything outside WorkBot. One that does needs a
// confirmation step between the model's call and the run.

export type Tool<Input = unknown> = {
  name: string;
  description: string;
  // An object schema: the Claude Agent SDK takes a tool's input as its
  // .shape, the map of its fields.
  input: z.ZodObject;
  // A method, so a Tool<{ expression: string }> is also a Tool. The tool
  // loop parses the model's input with `input` before run sees it.
  run(input: Input): Promise<string>;
};

// Types run's input from the schema.
export function tool<Schema extends z.ZodObject>(definition: {
  name: string;
  description: string;
  input: Schema;
  run(input: z.infer<Schema>): Promise<string>;
}): Tool {
  return definition;
}

// The JSON Schema both APIs accept. Every property is required and no other
// is allowed, as OpenAI's strict function tools need.
export function inputSchema(tool: Tool): Record<string, unknown> {
  const schema: Record<string, unknown> = { ...z.toJSONSchema(tool.input) };
  delete schema.$schema;
  return schema;
}

// One tool call as the model made it, with what WorkBot sent back.
export type ToolCall = {
  name: string;
  input: unknown;
  result: string;
  failed: boolean;
};

// Runs one call for either provider: finds the tool, parses the input with
// the tool's schema and runs it. An unknown tool, invalid input or a failure
// comes back as a failed result the model can read and act on, never as an
// exception that would end the turn.
export async function runTool(
  tools: readonly Tool[],
  name: string,
  input: unknown,
): Promise<ToolCall> {
  const failed = (result: string): ToolCall => ({
    name,
    input,
    result,
    failed: true,
  });
  const found = tools.find((candidate) => candidate.name === name);
  if (!found) {
    return failed(
      `There is no tool named "${name}". The tools are ${tools.map((candidate) => candidate.name).join(", ")}.`,
    );
  }
  const parsed = found.input.safeParse(input);
  if (!parsed.success) {
    return failed(
      `The input for ${name} doesn't match its schema: ${z.prettifyError(parsed.error)}`,
    );
  }
  try {
    return { name, input, result: await found.run(parsed.data), failed: false };
  } catch (error) {
    return failed(
      `${name} failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

const calculator = tool({
  name: "calculator",
  description:
    "Evaluates an arithmetic expression exactly. Call it for any calculation, even a simple one, instead of working it out yourself. It takes numbers, + - * / % ^ and parentheses, such as (1200 - 150) * 0.2.",
  input: z.object({
    expression: z.string().describe("The expression, such as 1234 * 5678"),
  }),
  async run({ expression }) {
    return String(calculate(expression));
  },
});

const readUrl = tool({
  name: "read_url",
  description:
    "Fetches a web page and returns its title and text, up to 8,000 characters. Call it to read a page before you rely on what it says, when you have its URL from the person or from web_search. It can't read pages on private networks.",
  input: z.object({
    url: z.string().describe("An http or https URL"),
  }),
  async run({ url }) {
    const page = await readPage(url);
    const heading = page.title ? `# ${page.title}\n` : "";
    return `${heading}${page.url}\n\n${page.text}`;
  },
});

const saveNoteTool = tool({
  name: "save_note",
  description:
    "Saves a note in WorkBot's database for later. Call it when the person asks you to remember, note or keep something, with the full text to keep in body.",
  input: z.object({
    title: z.string().describe("A short title, or an empty string"),
    body: z.string().describe("The text to keep, up to 4,000 characters"),
  }),
  async run(input) {
    const saved = await saveNote(input);
    return `Saved note ${saved.id}${saved.title ? ` "${saved.title}"` : ""}.`;
  },
});

function webSearch(key: string): Tool {
  return tool({
    name: "web_search",
    description:
      "Searches the web and returns up to 5 results, each with a title, a URL and a snippet. Call it for public information that the conversation and the company's documents don't give you, then read_url the best result before you answer from it.",
    input: z.object({
      query: z.string().describe("What to search for, in a few words"),
    }),
    async run({ query }) {
      const results = await searchWeb(query, { key });
      if (results.length === 0) {
        return `No results for "${query}". Try fewer or broader words.`;
      }
      return results
        .map((result, index) =>
          [`${index + 1}. ${result.title}`, result.url, result.snippet].join(
            "\n",
          ),
        )
        .join("\n\n");
    },
  });
}

// WorkBot's tools. web_search needs a Brave Search key, so it is registered
// only when one is configured.
export function workbotTools(braveKey = config.braveSearchKey): Tool[] {
  return [
    calculator,
    readUrl,
    saveNoteTool,
    ...(braveKey ? [webSearch(braveKey)] : []),
  ];
}
