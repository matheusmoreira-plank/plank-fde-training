import { z } from "zod";
import { currentRole } from "@/lib/acting";
import { permits, type Role } from "@/lib/auth-model";

// A tool is a function in WorkBot that the model can ask to run. The model
// picks a tool from its name and description, so each description says when
// to call it, not only what it does. Each tool holds its description and input
// schema next to the code that runs it, and each provider maps the schema into
// its own API format. The tools themselves are in src/lib/tools.ts and
// src/lib/knowledge-tools.ts.
//
// A tool that changes anything outside WorkBot needs a confirmation step
// between the model's call and the write: the ticket tools
// (src/lib/ticket-tools.ts) ask the person through confirm, and write
// nothing without it.

export type Tool<Input = unknown> = {
  name: string;
  description: string;
  // The lowest role that may call it, which its run checks itself.
  access: Role;
  // An object schema: the Claude Agent SDK takes a tool's input as its
  // .shape, the map of its fields.
  input: z.ZodObject;
  // A method, so a Tool<{ expression: string }> is also a Tool. It parses
  // its input with `input` itself, so the schema's defaults apply to every
  // caller.
  run(input: Input): Promise<string>;
};

// Types run's input from the schema, and makes run parse its input first.
export function tool<Schema extends z.ZodObject>(definition: {
  name: string;
  description: string;
  access: Role;
  input: Schema;
  run(input: z.infer<Schema>): Promise<string>;
}): Tool {
  return {
    name: definition.name,
    description: definition.description,
    access: definition.access,
    input: definition.input,
    // The role is checked on every run, whatever the model was offered or
    // told: a caller below the tool's access gets a sentence the model
    // reads, and nothing runs.
    run: (input) => {
      const role = currentRole();
      if (!permits(role, definition.access)) {
        return Promise.reject(
          new Error(
            `${definition.name} needs the ${definition.access} role, and this caller is ${role === "public" ? "not signed in" : `a ${role}`}, so it wasn't run. Tell the person, and offer what you can do instead.`,
          ),
        );
      }
      return definition.run(definition.input.parse(input));
    },
  };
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
