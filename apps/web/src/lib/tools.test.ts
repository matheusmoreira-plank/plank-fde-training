import { beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import { listNotes } from "@/lib/notes";
import { inputSchema, type Tool, workbotTools } from "@/lib/tools";

function find(tools: Tool[], name: string): Tool {
  const found = tools.find((tool) => tool.name === name);
  if (!found) throw new Error(`No ${name} tool.`);
  return found;
}

beforeEach(async () => {
  await query("delete from notes");
});

describe("workbotTools", () => {
  test("holds web_search only with a Brave Search key", () => {
    expect(workbotTools(undefined).map((tool) => tool.name)).toEqual([
      "calculator",
      "read_url",
      "save_note",
    ]);
    expect(workbotTools("brave-key").map((tool) => tool.name)).toEqual([
      "calculator",
      "read_url",
      "save_note",
      "web_search",
    ]);
  });

  test("each description says when to call the tool", () => {
    for (const tool of workbotTools("brave-key")) {
      expect(tool.description).toMatch(/Call it (for|to|when)/);
    }
  });

  test("each input schema is a strict JSON Schema object", () => {
    for (const tool of workbotTools("brave-key")) {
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
    const calculator = find(workbotTools(undefined), "calculator");
    expect(await calculator.run({ expression: "1234 * 5678" })).toBe("7006652");
  });

  test("save_note keeps the note in the database", async () => {
    const saveNote = find(workbotTools(undefined), "save_note");

    const result = await saveNote.run({
      title: "Laptop",
      body: "Ask IT about the cracked screen.",
    });

    const [saved] = await listNotes();
    expect(result).toBe(`Saved note ${saved.id} "Laptop".`);
    expect(saved.body).toBe("Ask IT about the cracked screen.");
  });
});
