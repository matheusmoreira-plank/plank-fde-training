import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NoObjectGeneratedError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { z } from "zod";
import { classify } from "@/lib/documents";
import { content, extract, fromPath, MAX_TEXT } from "@/lib/extract";
import type { Fetch } from "@/lib/web";

type GenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;
type Prompt = Parameters<MockLanguageModelV4["doGenerate"]>[0]["prompt"];

function reply(value: object | string): GenerateResult {
  return {
    content: [
      {
        type: "text",
        text: typeof value === "string" ? value : JSON.stringify(value),
      },
    ],
    finishReason: { unified: "stop", raw: undefined },
    usage: {
      inputTokens: {
        total: 100,
        noCache: 100,
        cacheRead: undefined,
        cacheWrite: undefined,
      },
      outputTokens: { total: 20, text: 20, reasoning: undefined },
    },
    warnings: [],
  };
}

const Receipt = z.object({
  vendor: z.string().describe("Who issued it"),
  total: z.number().describe("The amount due"),
  terms: z.string().nullable().describe("The payment terms"),
});

const receipt = { vendor: "Acme Supplies Co.", total: 413.64, terms: null };
const scored = [
  { field: "vendor", score: 0.98 },
  { field: "total", score: 0.95 },
  { field: "terms", score: 0.4 },
];
const text = {
  kind: "text" as const,
  text: "Acme Supplies Co. Total due: $413.64",
};

let folder: string;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "workbot-extract-"));
});

afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe("extract", () => {
  test("returns the record, a confidence per field and the fields under the threshold", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [reply({ data: receipt, confidence: scored })],
    });

    const result = await extract(text, Receipt, model);

    expect(result).toEqual({
      data: receipt,
      confidence: { vendor: 0.98, total: 0.95, terms: 0.4 },
      review: ["terms"],
      attempts: 1,
      usage: { inputTokens: 100, outputTokens: 20 },
    });
  });

  test("scores a field the model left out at 0, and keeps scores between 0 and 1", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        reply({
          data: receipt,
          confidence: [
            { field: "vendor", score: 1.4 },
            { field: "colour", score: 0.9 },
          ],
        }),
      ],
    });

    const result = await extract(text, Receipt, model, { threshold: 0.5 });

    expect(result.confidence).toEqual({ vendor: 1, total: 0, terms: 0 });
    expect(result.review).toEqual(["total", "terms"]);
  });

  test("sends a record that doesn't fit back with the reason, and takes the correction", async () => {
    const wrong = JSON.stringify({
      data: { ...receipt, total: "413.64" },
      confidence: scored,
    });
    const model = new MockLanguageModelV4({
      doGenerate: [reply(wrong), reply({ data: receipt, confidence: scored })],
    });

    const result = await extract(text, Receipt, model);

    expect(result.data).toEqual(receipt);
    expect(result.attempts).toBe(2);
    expect(result.usage).toEqual({ inputTokens: 200, outputTokens: 40 });
    expect(model.doGenerateCalls).toHaveLength(2);
    // The second call holds the first output as the assistant's own, then
    // why it didn't fit.
    const second: Prompt = model.doGenerateCalls[1].prompt;
    const roles = second.map((message) => message.role);
    expect(roles.slice(-3)).toEqual(["user", "assistant", "user"]);
    expect(JSON.stringify(second.at(-2))).toContain(
      JSON.stringify(wrong).slice(1, -1),
    );
    const correction = JSON.stringify(second.at(-1));
    expect(correction).toContain("That did not match the schema:");
    expect(correction).toContain("expected number, received string");
    expect(correction).toContain("data.total");
    expect(correction).toContain("Return the corrected record only.");
  });

  test("gives up after 3 misses", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [reply("not JSON"), reply("not JSON"), reply("{}")],
    });

    await expect(extract(text, Receipt, model)).rejects.toThrow(
      NoObjectGeneratedError,
    );
    expect(model.doGenerateCalls).toHaveLength(3);
  });
});

describe("content", () => {
  test("reads a page as its text, through the guarded fetch", async () => {
    const fetch: Fetch = async () =>
      new Response(
        "<title>Invoice INV-4471</title><p>Total due: <b>$413.64</b></p>",
        { headers: { "content-type": "text/html" } },
      );

    const parts = await content(
      { kind: "url", url: "https://example.com/invoice" },
      { fetch },
    );

    expect(parts).toEqual([
      {
        type: "text",
        text: "Invoice INV-4471\nhttps://example.com/invoice\n\nTotal due: $413.64",
      },
    ]);
  });

  test("refuses a page on a private address", async () => {
    await expect(
      content({ kind: "url", url: "http://10.0.0.5/invoice" }),
    ).rejects.toThrow("private network");
  });

  test("sends a PDF's bytes whole, as a file part", async () => {
    const data = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

    expect(
      await content({ kind: "file", data, mediaType: "application/pdf" }),
    ).toEqual([{ type: "file", data, mediaType: "application/pdf" }]);
  });

  test("cuts a long text at 20,000 characters, and says so", async () => {
    const [part] = await content({
      kind: "text",
      text: "a".repeat(MAX_TEXT + 5),
    });

    expect(part.type === "text" && part.text).toMatch(
      /^a{20000}\n\[The document goes on; WorkBot read the first 20,000 characters\.\]$/,
    );
  });
});

describe("fromPath", () => {
  test("reads a PDF or an image as a file, an HTML page as its text, and the rest as text", async () => {
    const pdf = join(folder, "invoice.pdf");
    const image = join(folder, "form.JPG");
    const page = join(folder, "posting.html");
    const email = join(folder, "email.txt");
    await writeFile(pdf, Buffer.from("%PDF-1.7"));
    await writeFile(image, Buffer.from([0xff, 0xd8]));
    await writeFile(
      page,
      "<title>Warehouse associate</title><h1>Join us</h1><script>x()</script>",
    );
    await writeFile(email, "From: dana@example.com\nSubject: Damaged");

    expect(await fromPath(pdf)).toEqual({
      kind: "file",
      data: new Uint8Array(Buffer.from("%PDF-1.7")),
      mediaType: "application/pdf",
    });
    expect(await fromPath(image)).toMatchObject({
      kind: "file",
      mediaType: "image/jpeg",
    });
    expect(await fromPath(page)).toEqual({
      kind: "text",
      text: "Warehouse associate\n\nJoin us",
    });
    expect(await fromPath(email)).toEqual({
      kind: "text",
      text: "From: dana@example.com\nSubject: Damaged",
    });
  });
});

describe("classify", () => {
  test("names the document's kind, on the same engine", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        reply({
          data: { kind: "email" },
          confidence: [{ field: "kind", score: 0.9 }],
        }),
      ],
    });

    expect(await classify(text, model)).toBe("email");
  });
});
