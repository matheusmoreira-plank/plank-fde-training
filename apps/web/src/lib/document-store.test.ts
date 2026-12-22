import { beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import { listDocuments, saveDocument } from "@/lib/document-store";
import { createRequest } from "@/lib/requests";

async function filed() {
  const result = await createRequest({ title: "Invoice", team: "finance" });
  if (!result.ok) throw new Error("The request was not filed.");
  return result.request;
}

const data = {
  vendor: "Acme Supplies Co.",
  number: "INV-4471",
  total: 1551.35,
};

beforeEach(async () => {
  await query("delete from requests");
});

describe("documents", () => {
  test("saves a document, and lists a request's documents oldest first", async () => {
    const request = await filed();
    const other = await filed();
    const first = await saveDocument({
      requestId: request.id,
      type: "invoice",
      name: "invoice-1.pdf",
      data,
      confidence: { vendor: 0.98, number: 0.97, total: 0.6 },
      review: ["total"],
    });
    const second = await saveDocument({
      requestId: request.id,
      type: "email",
      name: "Pasted text",
      data: { subject: "Damaged" },
      confidence: {},
      review: [],
    });
    await saveDocument({
      requestId: other.id,
      type: "job",
      name: "job.html",
      data: {},
      confidence: {},
      review: [],
    });

    expect(await listDocuments(request.id)).toEqual([first, second]);
    expect(first).toMatchObject({
      requestId: request.id,
      type: "invoice",
      name: "invoice-1.pdf",
      data,
      confidence: { vendor: 0.98, number: 0.97, total: 0.6 },
      review: ["total"],
    });
    // Each jsonb column holds JSON itself, not a string holding it.
    expect(
      await query(
        `select jsonb_typeof(data) as data, jsonb_typeof(confidence) as confidence,
           jsonb_typeof(review) as review from documents where id = $1`,
        [first.id],
      ),
    ).toEqual([{ data: "object", confidence: "object", review: "array" }]);
  });

  test("lists none for an id that isn't a request's, and deletes a request's documents with it", async () => {
    const request = await filed();
    await saveDocument({
      requestId: request.id,
      type: "letter",
      name: "form.png",
      data: {},
      confidence: {},
      review: [],
    });

    expect(await listDocuments("not-an-id")).toEqual([]);
    await query("delete from requests where id = $1", [request.id]);
    expect(await query("select id from documents")).toEqual([]);
  });
});
