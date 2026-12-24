import { beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import type { Embedder } from "@/lib/embeddings";
import {
  chunksOf,
  find,
  getDocument,
  grep,
  indexKnowledge,
  type KnowledgeDocument,
  listDocuments,
  resetIndexing,
} from "@/lib/knowledge";

// A stand-in for an embedding model: each word adds to one of 1024
// dimensions, so texts that share words point the same way. Real embeddings
// capture meaning; this captures overlap, which is enough to test the search.
function wordEmbedder(): Embedder & { calls: string[][] } {
  const calls: string[][] = [];
  return {
    model: "test-words",
    dimensions: 1024,
    calls,
    async embed(texts) {
      calls.push(texts);
      return texts.map((text) => {
        const vector = new Array<number>(1024).fill(0);
        for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) {
          let hash = 0;
          for (const char of word)
            hash = (hash * 31 + char.charCodeAt(0)) % 1024;
          vector[hash] += 1;
        }
        const length = Math.hypot(...vector) || 1;
        return vector.map((value) => value / length);
      });
    },
  };
}

beforeEach(async () => {
  await query("delete from chunks");
  resetIndexing();
});

describe("documents", () => {
  test("lists the 52 documents by path, and a section's alone", async () => {
    const all = await listDocuments();

    expect(all).toHaveLength(52);
    expect(all[0].path).toBe("faq/billing-and-invoices");
    expect(
      (await listDocuments(["faq"])).every((d) => d.section === "faq"),
    ).toBe(true);
  });

  test("reads a document by path, and nothing outside the sections or the folder", async () => {
    expect((await getDocument("policies/customer-refunds"))?.title).toBe(
      "Customer refunds",
    );
    expect(await getDocument("people/annual-leave", ["faq", "policies"])).toBe(
      undefined,
    );
    expect(await getDocument("policies/missing")).toBeUndefined();
    expect(await getDocument("../package")).toBeUndefined();
    expect(await getDocument("secrets/keys")).toBeUndefined();
  });
});

describe("chunksOf", () => {
  test("makes one chunk per ## section, with the document's title", async () => {
    const refunds = (await getDocument("policies/customer-refunds"))!;

    const chunks = chunksOf(refunds);

    expect(chunks.map((chunk) => chunk.heading)).toEqual([
      "What the customer refunds policy covers",
      "Which customers qualify for a refund",
      "Refund approval limits",
      "Issue an approved refund and tell the customer",
    ]);
    expect(chunks[2]).toMatchObject({
      path: "policies/customer-refunds",
      section: "policies",
      title: "Customer refunds",
      position: 2,
    });
    expect(chunks[2].body).toContain("- Up to $500: any support agent.");
    expect(chunks[2].body).not.toContain("## ");
  });
});

describe("indexKnowledge", () => {
  test("writes every chunk, then leaves unchanged documents alone", async () => {
    const first = await indexKnowledge();
    const [{ count }] = await query(
      "select count(*)::int as count from chunks",
    );

    expect(first).toMatchObject({ documents: 52, changed: 52 });
    expect(count).toBe(first.chunks);
    expect(first.chunks).toBeGreaterThan(52 * 3 - 1);
    expect(await indexKnowledge()).toMatchObject({ changed: 0 });
  });

  test("replaces an edited document's chunks and drops a removed one's", async () => {
    const documents = await listDocuments();
    await indexKnowledge({ documents });
    const edited: KnowledgeDocument[] = documents
      .filter((document) => document.path !== "faq/refunds")
      .map((document) =>
        document.path === "policies/customer-refunds"
          ? { ...document, body: "## Refund approval limits\n\nAsk Finance." }
          : document,
      );

    const report = await indexKnowledge({ documents: edited });

    expect(report).toMatchObject({ documents: 51, changed: 1 });
    const rows = await query(
      "select path, heading from chunks where path in ('faq/refunds', 'policies/customer-refunds')",
    );
    expect(rows).toEqual([
      { path: "policies/customer-refunds", heading: "Refund approval limits" },
    ]);
  });
});

describe("indexKnowledge, one statement per document", () => {
  test("leaves a document as it was when writing it fails", async () => {
    const documents = await listDocuments(["policies"]);
    await indexKnowledge({ documents });
    const before = await query(
      "select heading from chunks where path = 'policies/customer-refunds' order by position",
    );
    const broken: KnowledgeDocument[] = documents.map((document) =>
      document.path === "policies/customer-refunds"
        ? { ...document, title: "Customer refunds, edited" }
        : document,
    );
    // An embedder whose second vector has the wrong size makes the insert
    // fail partway through the document.
    const embedder = {
      model: "broken",
      dimensions: 1024,
      async embed(texts: string[]) {
        return texts.map((_, index) =>
          new Array<number>(index === 1 ? 3 : 1024).fill(0.5),
        );
      },
    };

    await expect(
      indexKnowledge({ documents: broken, embedder }),
    ).rejects.toThrow();

    const after = await query(
      "select heading, title from chunks where path = 'policies/customer-refunds' order by position",
    );
    expect(after.map((row) => row.heading)).toEqual(
      before.map((row) => row.heading),
    );
    expect(after.every((row) => row.title === "Customer refunds")).toBe(true);
  });
});

describe("find", () => {
  test("by words, ranks the chunk that holds most of the question's words first", async () => {
    const { mode, hits } = await find(
      "Who approves a refund over $500?",
      undefined,
    );

    expect(mode).toBe("words");
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.length).toBeLessThanOrEqual(10);
    expect(
      hits.slice(0, 3).map((hit) => `${hit.path}#${hit.heading}`),
    ).toContain("policies/customer-refunds#Refund approval limits");
  });

  test("builds the index on the first search that finds it empty", async () => {
    await find("refund", undefined);

    const [{ count }] = await query(
      "select count(*)::int as count from chunks",
    );
    expect(count).toBeGreaterThan(0);
  });

  test("searches only the sections given", async () => {
    const { hits } = await find("refund approval", undefined, ["people"]);

    expect(hits.every((hit) => hit.path.startsWith("people/"))).toBe(true);
  });

  test("by meaning, with an embedder over an index built with it", async () => {
    const embedder = wordEmbedder();
    await indexKnowledge({ embedder });

    const { mode, hits } = await find("refund approval limits", embedder, [
      "policies",
    ]);

    expect(mode).toBe("meaning");
    expect(`${hits[0].path}#${hits[0].heading}`).toBe(
      "policies/customer-refunds#Refund approval limits",
    );
    expect(hits[0].score).toBeGreaterThan(hits.at(-1)!.score);
    expect(embedder.calls.at(-1)).toEqual(["refund approval limits"]);
  });

  test("re-embeds every document for a new model, and compares only vectors of one model", async () => {
    const first = wordEmbedder();
    await indexKnowledge({ embedder: first });
    const second = { ...wordEmbedder(), model: "test-words-2" };

    const report = await indexKnowledge({ embedder: second });
    const models = await query("select distinct model from chunks");

    expect(report.changed).toBe(52);
    expect(models).toEqual([{ model: "test-words-2" }]);
    // The first model's vectors are gone, so its questions fall back to
    // words.
    resetIndexing();
    await indexKnowledge({ embedder: second });
    expect((await find("refund approval", second, ["policies"])).mode).toBe(
      "meaning",
    );
  });

  test("by words, and says so, when given an embedder over an index built without one", async () => {
    await find("refund approval", undefined);
    const embedder = wordEmbedder();

    const { mode, hits } = await find("refund approval", embedder, [
      "policies",
    ]);

    expect(mode).toBe("words");
    expect(hits.length).toBeGreaterThan(0);
    // The question isn't embedded, since no chunk has an embedding.
    expect(embedder.calls).toEqual([]);
  });
});

describe("grep", () => {
  test("finds lines across documents, each with its path and heading", async () => {
    const { matches } = await grep("\\$500", undefined, ["policies"]);

    expect(matches).toContainEqual({
      path: "policies/customer-refunds",
      heading: "Refund approval limits",
      line: "- Up to $500: any support agent.",
    });
  });

  test("searches one document, and refuses one outside the sections", async () => {
    const { matches } = await grep(
      "business days",
      "policies/customer-refunds",
    );

    expect(
      matches.every((match) => match.path === "policies/customer-refunds"),
    ).toBe(true);
    await expect(
      grep("leave", "people/annual-leave", ["faq", "policies"]),
    ).rejects.toThrow("There is no document at people/annual-leave.");
  });

  test("caps its output, and refuses a bad or slow pattern", async () => {
    const { matches, truncated } = await grep("e", undefined);

    expect(matches).toHaveLength(30);
    expect(truncated).toBe(true);
    await expect(grep("(refund", undefined)).rejects.toThrow(
      "isn't a valid regular expression",
    );
    await expect(grep("(a+)+$", undefined)).rejects.toThrow("repeated group");
  });

  test("refuses a repeat hidden behind an extra group", async () => {
    await expect(grep("((a+))+", undefined)).rejects.toThrow(/repeated group/);
    await expect(grep("((a)+)+", undefined)).rejects.toThrow(/repeated group/);
    await expect(grep("(a+)+", undefined)).rejects.toThrow(/repeated group/);
    await expect(grep("\\$500", undefined)).resolves.toBeDefined();
  });
});
