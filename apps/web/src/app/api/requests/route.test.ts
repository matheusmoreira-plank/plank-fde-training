import { beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import { GET, POST } from "./route";
import {
  createRequestResponse,
  errorResponse,
  listRequestsResponse,
} from "./types";

function post(body: string) {
  return POST(
    new Request("http://localhost/api/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    }),
  );
}

beforeEach(async () => {
  await query("delete from requests");
});

describe("/api/requests", () => {
  test("GET returns an empty list before anything is filed", async () => {
    const response = await GET();

    expect(response.status).toBe(200);
    expect(listRequestsResponse.parse(await response.json())).toEqual({
      requests: [],
    });
  });

  test("POST creates a request and answers 201 with it", async () => {
    const response = await post(
      JSON.stringify({ title: "  VPN access  ", team: "it" }),
    );

    expect(response.status).toBe(201);
    const { request } = createRequestResponse.parse(await response.json());
    expect(request).toMatchObject({
      title: "VPN access",
      team: "it",
      priority: "normal",
      status: "open",
    });
  });

  test("GET returns filed requests, newest first", async () => {
    await post(JSON.stringify({ title: "First", team: "people" }));
    await post(JSON.stringify({ title: "Second", team: "finance" }));

    const { requests } = listRequestsResponse.parse(await (await GET()).json());

    expect(requests.map((request) => request.title)).toEqual([
      "Second",
      "First",
    ]);
  });

  test("POST with invalid input answers 400 with the field errors", async () => {
    const response = await post(
      JSON.stringify({ title: "", team: "no-such-team" }),
    );

    expect(response.status).toBe(400);
    const body = errorResponse.parse(await response.json());
    expect(body.error).toBe("Invalid request");
    expect(Object.keys(body.errors).sort()).toEqual(["team", "title"]);
    expect(listRequestsResponse.parse(await (await GET()).json())).toEqual({
      requests: [],
    });
  });

  test.each(["[]", "null", '"Refund"', "42"])(
    "POST with JSON that is not an object (%s) answers 400 with errors.body",
    async (json) => {
      const response = await post(json);

      expect(response.status).toBe(400);
      const body = errorResponse.parse(await response.json());
      expect(body.error).toBe("Invalid request");
      expect(body.errors.body).toBeDefined();
      expect(listRequestsResponse.parse(await (await GET()).json())).toEqual({
        requests: [],
      });
    },
  );

  test("POST with a body that is not JSON answers 400", async () => {
    const response = await post("title=Refund");

    expect(response.status).toBe(400);
    expect(errorResponse.parse(await response.json())).toEqual({
      error: "Body is not JSON",
      errors: {},
    });
  });
});
