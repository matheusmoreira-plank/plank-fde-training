import { describe, expect, test, vi } from "vitest";
import { fileRequest } from "@/lib/file-request";

const filed = {
  request: {
    id: "8f1c2a4e-5b6d-4e7f-9a0b-1c2d3e4f5a6b",
    title: "New laptop",
    details: "",
    team: "it",
    priority: "high",
    status: "open",
    createdAt: "2026-12-21T15:00:00.000Z",
  },
};

function answer(status: number, body: unknown) {
  return vi.fn<typeof fetch>(async () => Response.json(body, { status }));
}

describe("fileRequest", () => {
  test("posts the values to /api/requests and says where the request went", async () => {
    const post = answer(201, filed);

    const result = await fileRequest(
      { title: " New laptop ", details: null, team: "it", priority: "high" },
      post,
    );

    expect(result).toEqual({
      status: "filed",
      message: 'Filed "New laptop" for IT. It\'s on the requests list.',
      requestId: filed.request.id,
    });
    const [url, init] = post.mock.calls[0];
    expect(url).toBe("/api/requests");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      title: "New laptop",
      details: "",
      team: "it",
      priority: "high",
    });
  });

  test("answers a form without a title or team on the page, without posting", async () => {
    const post = answer(201, filed);

    const result = await fileRequest(
      { title: "", details: null, team: null, priority: null },
      post,
    );

    expect(result).toEqual({
      status: "invalid",
      message: "Enter a title. Pick a team.",
    });
    expect(post).not.toHaveBeenCalled();
  });

  test("defaults an empty priority to normal", async () => {
    const post = answer(201, filed);

    await fileRequest({ title: "Refund", team: "finance", priority: "" }, post);

    expect(JSON.parse(String(post.mock.calls[0][1]?.body)).priority).toBe(
      "normal",
    );
  });

  test("passes on the API's field errors", async () => {
    const result = await fileRequest(
      { title: "Refund", team: "finance" },
      answer(400, {
        error: "Invalid request",
        errors: { title: ["Keep the title to 120 characters or fewer."] },
      }),
    );

    expect(result).toEqual({
      status: "invalid",
      message: "Keep the title to 120 characters or fewer.",
    });
  });

  test("fails when the server errs or can't be reached", async () => {
    expect(
      await fileRequest(
        { title: "Refund", team: "finance" },
        answer(500, { error: "boom" }),
      ),
    ).toMatchObject({ status: "failed" });
    expect(
      await fileRequest(
        { title: "Refund", team: "finance" },
        vi.fn<typeof fetch>(async () => {
          throw new TypeError("Failed to fetch");
        }),
      ),
    ).toEqual({
      status: "failed",
      message: "WorkBot couldn't reach the server. Try again in a moment.",
    });
  });
});
