import { beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import { listNotes } from "@/lib/notes";
import { z } from "zod";
import { inputSchema, runTool, type Tool, tool } from "@/lib/tool";
import { customerTools, employeeTools } from "@/lib/tools";

function find(tools: Tool[], name: string): Tool {
  const found = tools.find((tool) => tool.name === name);
  if (!found) throw new Error(`No ${name} tool.`);
  return found;
}

beforeEach(async () => {
  await query("delete from notes");
});

describe("employeeTools and customerTools", () => {
  test("give employees the knowledge base, notes and, with a Brave Search key, web search", () => {
    expect(employeeTools(undefined).map((tool) => tool.name)).toEqual([
      "find",
      "ls",
      "cat",
      "grep",
      "calculator",
      "read_url",
      "save_note",
      "find_contact",
    ]);
    expect(employeeTools("brave-key").map((tool) => tool.name)).toEqual([
      "find",
      "ls",
      "cat",
      "grep",
      "calculator",
      "read_url",
      "save_note",
      "find_contact",
      "web_search",
    ]);
  });

  test("give customers the knowledge base, the calculator and page reading only", () => {
    expect(customerTools().map((tool) => tool.name)).toEqual([
      "find",
      "ls",
      "cat",
      "grep",
      "calculator",
      "read_url",
    ]);
  });

  test("each description says when to call the tool", () => {
    for (const tool of employeeTools("brave-key")) {
      expect(tool.description).toMatch(/Call it (for|to|when)/);
    }
  });

  test("each input schema is a strict JSON Schema object", () => {
    for (const tool of employeeTools("brave-key")) {
      const schema = inputSchema(tool);
      const properties = Object.keys(schema.properties as object);
      expect(schema).toMatchObject({
        type: "object",
        additionalProperties: false,
        required: properties,
      });
      expect(schema).not.toHaveProperty("$schema");
    }
  });

  test("calculator answers exactly", async () => {
    const calculator = find(employeeTools(undefined), "calculator");
    expect(await calculator.run({ expression: "1234 * 5678" })).toBe("7006652");
  });

  test("save_note keeps the note in the database", async () => {
    const saveNote = find(employeeTools(undefined), "save_note");

    const result = await saveNote.run({
      title: "Laptop",
      body: "Ask IT about the cracked screen.",
    });

    const [saved] = await listNotes();
    expect(result).toBe(`Saved note ${saved.id} "Laptop".`);
    expect(saved.body).toBe("Ask IT about the cracked screen.");
  });
});

describe("runTool", () => {
  const tools = [
    tool({
      name: "divide",
      description: "Divides a by b.",
      input: z.object({ a: z.number(), b: z.number() }),
      async run({ a, b }) {
        if (b === 0) throw new Error("b is 0.");
        return String(a / b);
      },
    }),
  ];

  test("runs the tool with the parsed input", async () => {
    expect(await runTool(tools, "divide", { a: 6, b: 3 })).toEqual({
      name: "divide",
      input: { a: 6, b: 3 },
      result: "2",
      failed: false,
    });
  });

  test("answers an unknown tool with the tools there are", async () => {
    expect(await runTool(tools, "multiply", {})).toMatchObject({
      result: 'There is no tool named "multiply". The tools are divide.',
      failed: true,
    });
  });

  test("answers invalid input with what is wrong, without running", async () => {
    const call = await runTool(tools, "divide", { a: "6" });
    expect(call.failed).toBe(true);
    expect(call.result).toMatch(
      /^The input for divide doesn't match its schema:/,
    );
    expect(call.result).toContain("a");
    expect(call.result).toContain("b");
  });

  test("answers a failure with its message, instead of throwing", async () => {
    expect(await runTool(tools, "divide", { a: 1, b: 0 })).toMatchObject({
      result: "divide failed: b is 0.",
      failed: true,
    });
  });
});
