// Written by pnpm generate from content/entities/location.json: don't edit it.
import { beforeAll, describe, expect, test, vi } from "vitest";
import { bearer } from "@/lib/fixtures/auth";
import { GET, POST } from "./route";
import {
  createLocationResponse,
  errorResponse,
  listLocationsResponse,
} from "./types";

// connection() needs a Next.js request scope, which a unit test doesn't have.
vi.mock("next/server", () => ({ connection: vi.fn(async () => {}) }));

let headers: Record<string, string> = {};
beforeAll(async () => {
  headers = await bearer("agent");
});

const post = (body: unknown, as = headers) =>
  POST(
    new Request("http://localhost/api/admin/locations", {
      method: "POST",
      headers: as,
      body: JSON.stringify(body),
    }),
  );

describe("/api/admin/locations", () => {
  test("POST creates one from its required fields, and GET lists it", async () => {
    const response = await post({ name: "A name", city: "A city" });

    expect(response.status).toBe(201);
    const { location } = createLocationResponse.parse(await response.json());
    const listed = listLocationsResponse.parse(
      await (await GET(new Request("http://localhost", { headers }))).json(),
    );
    expect(listed.locations.map((entry) => entry.id)).toContain(location.id);
  });

  test("POST refuses one without its name, naming the field", async () => {
    const response = await post({ city: "A city" });

    expect(response.status).toBe(400);
    expect(errorResponse.parse(await response.json()).errors).toHaveProperty(
      "name",
    );
  });

  test("POST refuses a caller with no key, and one whose role is too low", async () => {
    expect((await post({ name: "A name", city: "A city" }, {})).status).toBe(
      401,
    );
    expect(
      (await post({ name: "A name", city: "A city" }, await bearer("viewer")))
        .status,
    ).toBe(403);
  });
});
