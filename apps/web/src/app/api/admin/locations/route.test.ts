// Written by pnpm generate from content/entities/location.json: don't edit it.
import { describe, expect, test, vi } from "vitest";
import { GET, POST } from "./route";
import {
  createLocationResponse,
  errorResponse,
  listLocationsResponse,
} from "./types";

// connection() needs a Next.js request scope, which a unit test doesn't have.
vi.mock("next/server", () => ({ connection: vi.fn(async () => {}) }));

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/admin/locations", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );

describe("/api/admin/locations", () => {
  test("POST creates one from its required fields, and GET lists it", async () => {
    const response = await post({ name: "A name", city: "A city" });

    expect(response.status).toBe(201);
    const { location } = createLocationResponse.parse(await response.json());
    const listed = listLocationsResponse.parse(await (await GET()).json());
    expect(listed.locations.map((entry) => entry.id)).toContain(location.id);
  });

  test("POST refuses one without its name, naming the field", async () => {
    const response = await post({ city: "A city" });

    expect(response.status).toBe(400);
    expect(errorResponse.parse(await response.json()).errors).toHaveProperty(
      "name",
    );
  });
});
