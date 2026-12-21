import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import { intake, triage, triageSchema } from "@/lib/intake";
import { listRequests } from "@/lib/requests";

// A small model that triages every message the same way.
function triager(fields: Record<string, unknown>) {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text: JSON.stringify(fields) }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: {
          total: 10,
          noCache: 10,
          cacheRead: undefined,
          cacheWrite: undefined,
        },
        outputTokens: { total: 5, text: 5, reasoning: undefined },
      },
      warnings: [],
    }),
  });
}

const email = `Hi team,

The label printer in the Porto warehouse jams on every job since this morning, so we can't ship today's orders.

Thanks,
Rita`;

const printer = {
  title: "Label printer in the Porto warehouse jams on every job",
  body: "The label printer in the Porto warehouse jams on every job since this morning, so we can't ship today's orders.",
  team: "operations",
  priority: "high",
};

beforeEach(async () => {
  await query("delete from requests");
});

describe("triage", () => {
  test("sends the message, and the routing rules in the schema's descriptions", async () => {
    const model = triager(printer);

    expect(await triage(email, model)).toEqual(printer);

    const [call] = model.doGenerateCalls;
    expect(JSON.stringify(call.prompt)).toContain("jams on every job");
    // The rules reach the model as the JSON Schema of the output.
    expect(JSON.stringify(call.responseFormat)).toContain(
      "equipment such as printers and scanners",
    );
    expect(call.providerOptions).toEqual({ openai: { store: false } });
  });

  test("keeps the rules in the field descriptions", () => {
    expect(triageSchema.shape.team.description).toContain("operations:");
    expect(triageSchema.shape.priority.description).toContain("urgent:");
  });
});

describe("intake", () => {
  test("files the triaged request, with the body as its details", async () => {
    const result = await intake(email, triager(printer));

    expect(result.ok).toBe(true);
    const [filed] = await listRequests();
    expect(filed).toMatchObject({
      title: printer.title,
      details: printer.body,
      team: "operations",
      priority: "high",
      status: "open",
    });
  });

  test("cuts a body over 2,000 characters to fit, and still files the request", async () => {
    const result = await intake(
      email,
      triager({ ...printer, body: `${"word ".repeat(600)}end` }),
    );

    expect(result.ok).toBe(true);
    const [filed] = await listRequests();
    expect(filed.details).toHaveLength(2_000);
    expect(filed.details.endsWith("…")).toBe(true);
  });

  test("refuses a title over 120 characters before it reaches the database", async () => {
    const result = await intake(
      email,
      triager({ ...printer, title: "x".repeat(121) }),
    );

    expect(result).toEqual({
      ok: false,
      errors: { title: ["Keep the title to 120 characters or fewer."] },
    });
    expect(await listRequests()).toEqual([]);
  });
});
