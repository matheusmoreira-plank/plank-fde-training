import { beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import {
  fileDocument,
  listDocuments,
  saveDocument,
} from "@/lib/document-store";
import { createRequest, listRequests } from "@/lib/requests";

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

  test("files a request and its document together", async () => {
    const filed = await fileDocument(
      {
        title: "Pay Acme Supplies Co. invoice INV-4471, USD 1,551.35",
        team: "finance",
      },
      {
        type: "invoice",
        name: "invoice-1.pdf",
        data,
        confidence: { vendor: 0.98 },
        review: ["total"],
      },
    );

    if (!filed.ok) throw new Error("Nothing was filed.");
    expect(filed.request).toMatchObject({
      title: "Pay Acme Supplies Co. invoice INV-4471, USD 1,551.35",
      team: "finance",
      priority: "normal",
      status: "open",
    });
    expect(await listRequests()).toEqual([filed.request]);
    expect(await listDocuments(filed.request.id)).toEqual([filed.document]);
    expect(filed.document).toMatchObject({
      type: "invoice",
      data,
      review: ["total"],
    });
  });

  test("files neither when the document can't be saved, or the request is invalid", async () => {
    // A name over 200 characters fails the documents table's check.
    await expect(
      fileDocument(
        { title: "Pay an invoice", team: "finance" },
        {
          type: "invoice",
          name: "x".repeat(201),
          data,
          confidence: {},
          review: [],
        },
      ),
    ).rejects.toThrow();
    expect(await listRequests()).toEqual([]);

    const invalid = await fileDocument(
      { title: "", team: "finance" },
      {
        type: "invoice",
        name: "invoice.pdf",
        data,
        confidence: {},
        review: [],
      },
    );
    expect(invalid).toEqual({
      ok: false,
      errors: { title: ["Enter a title."] },
    });
    expect(await query("select id from documents")).toEqual([]);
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
