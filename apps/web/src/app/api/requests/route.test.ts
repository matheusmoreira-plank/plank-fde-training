import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import { createRequest } from "@/lib/requests";
import { GET, POST } from "./route";
import {
  createRequestResponse,
  errorResponse,
  listRequestsResponse,
} from "./types";
import { bearer } from "@/lib/fixtures/auth";

// Each request signs in as an agent, with a real key (src/lib/auth.ts).
let auth: Record<string, string> = {};
beforeAll(async () => {
  auth = await bearer("agent");
});

function post(body: string) {
  return POST(
    new Request("http://localhost/api/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...auth },
      body,
    }),
  );
}

beforeEach(async () => {
  await query("delete from requests");
});

describe("/api/requests", () => {
  test("GET returns an empty list before anything is filed", async () => {
    const response = await GET(
      new Request("http://localhost/api/requests", { headers: auth }),
    );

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

  test("GET returns the newest 100 requests, however many are filed", async () => {
    for (let n = 1; n <= 101; n++) {
      await createRequest({ title: `Request ${n}`, team: "it" });
    }

    const { requests } = listRequestsResponse.parse(
      await (
        await GET(
          new Request("http://localhost/api/requests", { headers: auth }),
        )
      ).json(),
    );

    expect(requests).toHaveLength(100);
    expect(requests[0].title).toBe("Request 101");
    expect(requests.at(-1)?.title).toBe("Request 2");
  });

  test("GET returns filed requests, newest first", async () => {
    await post(JSON.stringify({ title: "First", team: "people" }));
    await post(JSON.stringify({ title: "Second", team: "finance" }));

    const { requests } = listRequestsResponse.parse(
      await (
        await GET(
          new Request("http://localhost/api/requests", { headers: auth }),
        )
      ).json(),
    );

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
    expect(
      listRequestsResponse.parse(
        await (
          await GET(
            new Request("http://localhost/api/requests", { headers: auth }),
          )
        ).json(),
      ),
    ).toEqual({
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
      expect(
        listRequestsResponse.parse(
          await (
            await GET(
              new Request("http://localhost/api/requests", { headers: auth }),
            )
          ).json(),
        ),
      ).toEqual({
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

describe("/api/requests's callers", () => {
  test("answers 401 with no key, and 403 to a viewer's POST", async () => {
    const body = JSON.stringify({ title: "A", team: "it" });
    expect(
      (await GET(new Request("http://localhost/api/requests"))).status,
    ).toBe(401);
    const viewer = await bearer("viewer");
    expect(
      (
        await GET(
          new Request("http://localhost/api/requests", { headers: viewer }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await POST(
          new Request("http://localhost/api/requests", {
            method: "POST",
            headers: viewer,
            body,
          }),
        )
      ).status,
    ).toBe(403);
  });
});
