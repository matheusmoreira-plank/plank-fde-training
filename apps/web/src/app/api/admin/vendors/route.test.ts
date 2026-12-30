// Written by pnpm generate from content/entities/vendor.json: don't edit it.
import { beforeAll, describe, expect, test, vi } from "vitest";
import { bearer } from "@/lib/fixtures/auth";
import { GET, POST } from "./route";
import {
  createVendorResponse,
  errorResponse,
  listVendorsResponse,
} from "./types";

// connection() needs a Next.js request scope, which a unit test doesn't have.
vi.mock("next/server", () => ({ connection: vi.fn(async () => {}) }));

let headers: Record<string, string> = {};
beforeAll(async () => {
  headers = await bearer("agent");
});

const post = (body: unknown, as = headers) =>
  POST(
    new Request("http://localhost/api/admin/vendors", {
      method: "POST",
      headers: as,
      body: JSON.stringify(body),
    }),
  );

describe("/api/admin/vendors", () => {
  test("POST creates one from its required fields, and GET lists it", async () => {
    const response = await post({ name: "A name" });

    expect(response.status).toBe(201);
    const { vendor } = createVendorResponse.parse(await response.json());
    const listed = listVendorsResponse.parse(
      await (await GET(new Request("http://localhost", { headers }))).json(),
    );
    expect(listed.vendors.map((entry) => entry.id)).toContain(vendor.id);
  });

  test("POST refuses one without its name, naming the field", async () => {
    const response = await post({});

    expect(response.status).toBe(400);
    expect(errorResponse.parse(await response.json()).errors).toHaveProperty(
      "name",
    );
  });

  test("POST refuses a caller with no key, and one whose role is too low", async () => {
    expect((await post({ name: "A name" }, {})).status).toBe(401);
    expect(
      (await post({ name: "A name" }, await bearer("viewer"))).status,
    ).toBe(403);
  });
});
