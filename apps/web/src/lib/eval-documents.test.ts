import { MockLanguageModelV4 } from "ai/test";
import type { Page } from "playwright-core";
import { describe, expect, test } from "vitest";
import type { Email } from "@/lib/document-model";
import {
  extractionScore,
  labeledDocuments,
  render,
  scoreDocument,
} from "@/lib/eval-documents";

type GenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

function reply(value: object): GenerateResult {
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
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

// A page getter that fails the test if it's asked: text is read without
// Chrome.
const noPage = async (): Promise<Page> => {
  throw new Error("The page was asked for.");
};

describe("labeledDocuments", () => {
  test("loads the 32 documents: 10 invoices, 8 emails, 8 jobs and 6 letters", async () => {
    const documents = await labeledDocuments();

    expect(documents).toHaveLength(32);
    const count = (kind: string) =>
      documents.filter((document) => document.kind === kind).length;
    expect([
      count("invoice"),
      count("email"),
      count("job"),
      count("letter"),
    ]).toEqual([10, 8, 8, 6]);
    for (const document of documents) {
      expect(Object.keys(document.fields).length).toBeGreaterThan(0);
    }
  });
});

describe("render", () => {
  test("reads an email as text and a job posting as page text, without Chrome", async () => {
    const documents = await labeledDocuments();
    const email = documents.find(({ file }) => file === "email-1.txt")!;
    const job = documents.find(({ file }) => file === "job-1.html")!;

    const emailRendered = await render(email, noPage);
    const jobRendered = await render(job, noPage);

    expect(emailRendered.readAs).toBe("text");
    expect(emailRendered.source).toMatchObject({ kind: "text" });
    expect(
      emailRendered.source.kind === "text" && emailRendered.source.text,
    ).toContain("Dana Ortiz");
    expect(jobRendered.readAs).toBe("page text");
  });
});

describe("scoreDocument and extractionScore", () => {
  const document = {
    file: "email-1.txt",
    kind: "email" as const,
    source: "golden" as const,
    smoke: false,
    fields: {
      from: "Dana Ortiz",
      intent: "complaint",
      urgency: "high",
      actions: ["replacement"],
    },
  };
  const email: Email = {
    from: "Dana Ortiz",
    to: ["support@workbot.example"],
    subject: "Order 58214 arrived damaged",
    intent: "complaint",
    actions: ["replacement"],
    urgency: "low",
  };
  const confidence = Object.keys(email).map((field) => ({
    field,
    score: 0.9,
  }));

  test("scores the fields against the labels, and the share right", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        reply({
          data: { kind: "email" },
          confidence: [{ field: "kind", score: 0.99 }],
        }),
        reply({ data: email, confidence }),
      ],
    });

    const result = await scoreDocument(
      document,
      { kind: "text", text: "From: Dana Ortiz" },
      model,
    );

    expect(result).toEqual({
      classified: "email",
      scored: 4,
      wrong: [{ field: "urgency", got: "low" }],
    });
    expect(extractionScore(document, result)).toBe(0.75);
  });

  test("keeps a wrong kind when the extraction after it fails", async () => {
    // The kind comes out wrong, then no reply fits the schema.
    const model = new MockLanguageModelV4({
      doGenerate: [
        reply({
          data: { kind: "letter" },
          confidence: [{ field: "kind", score: 0.6 }],
        }),
        reply({ data: { from: 4 }, confidence }),
        reply({ data: { from: 4 }, confidence }),
        reply({ data: { from: 4 }, confidence }),
      ],
    });

    const result = await scoreDocument(
      document,
      { kind: "text", text: "From: Dana Ortiz" },
      model,
    );

    expect(result.classified).toBe("letter");
    expect(result.wrong.map(({ field }) => field)).toEqual(
      Object.keys(document.fields),
    );
    expect(extractionScore(document, result)).toBe(0);
  });

  test("still fails on a provider's error after a wrong kind", async () => {
    let calls = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        calls += 1;
        if (calls === 1) {
          return reply({
            data: { kind: "letter" },
            confidence: [{ field: "kind", score: 0.6 }],
          });
        }
        throw new Error("Overloaded.");
      },
    });

    await expect(
      scoreDocument(
        document,
        { kind: "text", text: "From: Dana Ortiz" },
        model,
      ),
    ).rejects.toThrow("Overloaded.");
  });

  test("still fails when the kind was right and the extraction fails", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        reply({
          data: { kind: "email" },
          confidence: [{ field: "kind", score: 0.99 }],
        }),
        reply({ data: { from: 4 }, confidence }),
        reply({ data: { from: 4 }, confidence }),
        reply({ data: { from: 4 }, confidence }),
      ],
    });

    await expect(
      scoreDocument(
        document,
        { kind: "text", text: "From: Dana Ortiz" },
        model,
      ),
    ).rejects.toThrow();
  });

  test("scores 0 when the kind came out wrong, whatever the fields", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        reply({
          data: { kind: "letter" },
          confidence: [{ field: "kind", score: 0.6 }],
        }),
        reply({ data: { ...email, urgency: "high" }, confidence }),
      ],
    });

    const result = await scoreDocument(
      document,
      { kind: "text", text: "From: Dana Ortiz" },
      model,
    );

    expect(result.wrong).toEqual([]);
    expect(extractionScore(document, result)).toBe(0);
  });
});
