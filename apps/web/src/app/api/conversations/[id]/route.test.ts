import { describe, expect, test, vi } from "vitest";
import { saveConversation } from "@/lib/history";
import { POST } from "./link/route";
import { GET } from "./route";
import { conversationResponse, errorResponse, linkResponse } from "./types";

// The browser's visitor cookie, which a unit test sets itself.
const visitor = vi.hoisted(() => ({ id: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) =>
      name === "visitor" && visitor.id ? { value: visitor.id } : undefined,
  })),
  headers: vi.fn(async () => new Headers()),
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => {}),
}));

const context = (id: string) => ({ params: Promise.resolve({ id }) });
const request = (method = "GET") =>
  new Request("http://localhost/api/conversations/x", { method });

describe("/api/conversations/[id]", () => {
  test("GET gives the caller's server copy, and someone else's is not found", async () => {
    visitor.id = crypto.randomUUID();
    const id = crypto.randomUUID();
    const messages = [
      {
        id: "SM-1",
        role: "user" as const,
        parts: [{ type: "text" as const, text: "From WhatsApp" }],
        metadata: { channel: "whatsapp" },
      },
    ];
    await saveConversation(id, `visitor:${visitor.id}`, messages);

    const mine = await GET(request(), context(id));
    expect(mine.status).toBe(200);
    expect(conversationResponse.parse(await mine.json()).messages).toEqual(
      messages,
    );

    visitor.id = crypto.randomUUID();
    const theirs = await GET(request(), context(id));
    expect(theirs.status).toBe(404);
    errorResponse.parse(await theirs.json());
  });

  test("POST /link gives a code for the conversation, and needs the cookie", async () => {
    visitor.id = crypto.randomUUID();
    const response = await POST(request("POST"), context(crypto.randomUUID()));
    expect(response.status).toBe(201);
    expect(linkResponse.parse(await response.json()).code).toHaveLength(8);

    expect((await POST(request("POST"), context("not-a-uuid"))).status).toBe(
      400,
    );
    // A conversation kept for someone else can't be carried on.
    const theirs = crypto.randomUUID();
    await saveConversation(theirs, "visitor:someone-else", []);
    expect((await POST(request("POST"), context(theirs))).status).toBe(409);
    visitor.id = undefined;
    expect(
      (await POST(request("POST"), context(crypto.randomUUID()))).status,
    ).toBe(401);
  });
});
