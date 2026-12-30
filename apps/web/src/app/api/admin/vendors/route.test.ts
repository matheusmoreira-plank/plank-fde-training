// Written by pnpm generate from content/entities/vendor.json: don't edit it.
import { describe, expect, test, vi } from "vitest";
import { GET, POST } from "./route";
import {
  createVendorResponse,
  errorResponse,
  listVendorsResponse,
} from "./types";

// connection() needs a Next.js request scope, which a unit test doesn't have.
vi.mock("next/server", () => ({ connection: vi.fn(async () => {}) }));

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/admin/vendors", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );

describe("/api/admin/vendors", () => {
  test("POST creates one from its required fields, and GET lists it", async () => {
    const response = await post({ name: "A name" });

    expect(response.status).toBe(201);
    const { vendor } = createVendorResponse.parse(await response.json());
    const listed = listVendorsResponse.parse(await (await GET()).json());
    expect(listed.vendors.map((entry) => entry.id)).toContain(vendor.id);
  });

  test("POST refuses one without its name, naming the field", async () => {
    const response = await post({});

    expect(response.status).toBe(400);
    expect(errorResponse.parse(await response.json()).errors).toHaveProperty(
      "name",
    );
  });
});
