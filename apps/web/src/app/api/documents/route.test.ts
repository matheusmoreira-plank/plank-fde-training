import { strToU8, zipSync } from "fflate";
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { inngest } from "@/inngest/client";
import { query } from "@/lib/db";
import { docxFrom } from "@/lib/docx";
import { DOCX } from "@/lib/files";
import { bearer } from "@/lib/fixtures/auth";
import { getItem } from "@/lib/inbox";
import { GET } from "./[id]/route";
import { POST } from "./route";
import { documentState, errorResponse } from "./types";

// No engine runs in the tests, so the client's send is a spy, and no model
// is called: the route keeps the document and answers at once.
const send = vi.spyOn(inngest, "send");

let auth: Record<string, string> = {};
let other: Record<string, string> = {};
beforeAll(async () => {
  auth = await bearer("agent");
  other = await bearer("agent");
});

function postJson(body: string, headers = auth) {
  return POST(
    new Request("http://localhost/api/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body,
    }),
  );
}

function postFile(file: File) {
  const form = new FormData();
  form.set("document", file);
  return POST(
    new Request("http://localhost/api/documents", {
      method: "POST",
      headers: auth,
      body: form,
    }),
  );
}

const getState = (id: string, headers = auth) =>
  GET(new Request(`http://localhost/api/documents/${id}`, { headers }), {
    params: Promise.resolve({ id }),
  });

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);

beforeEach(async () => {
  await query("delete from inbox");
  send.mockReset();
  send.mockResolvedValue({ ids: ["event-1"] });
});

describe("POST /api/documents", () => {
  test("keeps a file by its bytes, hands it to the workflow under its sender, and answers 202 at once", async () => {
    const started = performance.now();
    const response = await postFile(
      new File([PDF], "scan.png", { type: "image/png" }),
    );

    expect(response.status).toBe(202);
    expect(performance.now() - started).toBeLessThan(1_000);
    const state = documentState.parse(await response.json());
    expect(state).toMatchObject({ name: "scan.png", status: "received" });
    expect(state.href).toBe(`/api/documents/${state.id}`);
    expect(response.headers.get("location")).toBe(state.href);
    // A PDF named as an image is kept as a PDF.
    expect((await getItem(state.id))?.mediaType).toBe("application/pdf");
    const [events] = send.mock.calls[0] as unknown as [
      { name: string; data: { id: string; sender: string } }[],
    ];
    expect(events[0]).toMatchObject({
      name: "document/received",
      data: { id: state.id, sender: expect.any(String) },
    });
  });

  test("keeps pasted text and a page's address in the inbox beside files", async () => {
    const text = await postJson(
      JSON.stringify({ text: "Invoice INV-1 from Acme, total 100 USD." }),
    );
    const page = await postJson(
      JSON.stringify({ url: "https://example.com/invoice" }),
    );

    expect(text.status).toBe(202);
    expect(page.status).toBe(202);
    const kept = await query(
      `select media_type, convert_from(bytes, 'UTF8') as body from inbox order by created_at`,
    );
    expect(kept).toEqual([
      {
        media_type: "text/plain",
        body: "Invoice INV-1 from Acme, total 100 USD.",
      },
      { media_type: "text/uri-list", body: "https://example.com/invoice" },
    ]);
  });

  test("keeps a Word contract, which the workflow reads as its text", async () => {
    const response = await postFile(
      new File(
        [docxFrom(["Governed by [-Delaware-][+California+]."])],
        "a.docx",
      ),
    );
    expect(response.status).toBe(202);
    const state = documentState.parse(await response.json());
    expect((await getItem(state.id))?.mediaType).toBe(DOCX);
  });

  test.each([
    ["a body that isn't JSON", () => postJson("{")],
    [
      "text and a url both",
      () =>
        postJson(
          JSON.stringify({
            text: "A long enough text.",
            url: "https://example.com/",
          }),
        ),
    ],
    ["neither", () => postJson(JSON.stringify({}))],
    [
      "a private address",
      () => postJson(JSON.stringify({ url: "http://192.168.1.20/invoice" })),
    ],
    [
      "a text too short to be a document",
      () => postJson(JSON.stringify({ text: "Hi" })),
    ],
    [
      "a file of the wrong type",
      () => postFile(new File(["a note"], "note.txt", { type: "text/plain" })),
    ],
    [
      "an empty file",
      () => postFile(new File([], "invoice.pdf", { type: "application/pdf" })),
    ],
    [
      "a text file named as a Word document",
      () =>
        postFile(new File(["Just a note."], "contract.docx", { type: DOCX })),
    ],
    [
      "a broken archive, which opens as a zip",
      () =>
        postFile(
          new File(["PK\u0003\u0004 not really an archive"], "contract.docx", {
            type: DOCX,
          }),
        ),
    ],
    [
      "a spreadsheet, which goes to /admin/sheets",
      () =>
        postFile(
          new File(
            [zipSync({ "xl/workbook.xml": strToU8("<workbook/>") })],
            "orders.xlsx",
          ),
        ),
    ],
  ])("turns down %s with 400, and keeps nothing", async (_, sendIt) => {
    const response = await sendIt();

    expect(response.status).toBe(400);
    errorResponse.parse(await response.json());
    expect(await query("select id from inbox")).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  test("answers 401 without a key, and 503 when the engine can't be told", async () => {
    const anonymous = await POST(
      new Request("http://localhost/api/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "A long enough text." }),
      }),
    );
    expect(anonymous.status).toBe(401);

    send.mockRejectedValue(new Error("fetch failed"));
    const response = await postJson(
      JSON.stringify({ text: "A long enough text." }),
    );
    expect(response.status).toBe(503);
    expect(await query("select id from inbox")).toEqual([]);
  });
});

describe("GET /api/documents/[id]", () => {
  test("reports the document's state to its sender, and to no other sender", async () => {
    const kept = documentState.parse(
      await (
        await postJson(JSON.stringify({ text: "A long enough text." }))
      ).json(),
    );
    await query(
      `update inbox set status = 'awaiting_review', type = 'invoice' where id = $1`,
      [kept.id],
    );

    const mine = await getState(kept.id);
    expect(mine.status).toBe(200);
    expect(documentState.parse(await mine.json())).toMatchObject({
      status: "awaiting_review",
      type: "invoice",
    });
    expect((await getState(kept.id, other)).status).toBe(404);
    expect((await getState("not-an-id")).status).toBe(404);
  });
});
