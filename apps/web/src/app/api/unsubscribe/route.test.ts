import { afterEach, beforeEach, expect, test } from "vitest";
import { config } from "@/lib/config";
import { query } from "@/lib/db";
import { isSuppressed, unsubscribeToken } from "@/lib/outreach";
import { GET, POST } from "./route";
import { errorResponse, unsubscribeResponse } from "./types";

const SECRET = "test-unsubscribe-secret";
const original = config.outreach.unsubscribeSecret;

beforeEach(async () => {
  config.outreach.unsubscribeSecret = SECRET;
  await query("delete from suppressions");
});

afterEach(() => {
  config.outreach.unsubscribeSecret = original;
});

const link = (token: string) =>
  `http://localhost/api/unsubscribe?token=${encodeURIComponent(token)}`;

test("POST, as a one-click unsubscribe sends it, suppresses the token's address", async () => {
  const response = await POST(
    new Request(link(unsubscribeToken("info@cedarridge.example", SECRET)), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "List-Unsubscribe=One-Click",
    }),
  );

  expect(response.status).toBe(200);
  expect(unsubscribeResponse.parse(await response.json())).toEqual({
    unsubscribed: true,
  });
  expect(await isSuppressed("info@cedarridge.example")).toBe(true);
});

test("GET shows a button and suppresses no one, as a mail scanner's look must not", async () => {
  const response = await GET(
    new Request(link(unsubscribeToken("info@cedarridge.example", SECRET))),
  );

  expect(response.status).toBe(200);
  expect(await response.text()).toContain('<form method="post"');
  expect(await isSuppressed("info@cedarridge.example")).toBe(false);
});

test("answers 503, not 400, when the server has no secret to check a link with", async () => {
  const token = unsubscribeToken("info@cedarridge.example", SECRET);
  config.outreach.unsubscribeSecret = undefined;
  for (const response of [
    await POST(new Request(link(token), { method: "POST" })),
    await GET(new Request(link(token))),
  ]) {
    expect(response.status).toBe(503);
    errorResponse.parse(await response.json());
  }
});

test("a forged token is refused with 400, and suppresses no one", async () => {
  const real = unsubscribeToken("info@cedarridge.example", SECRET);
  const forged = `${Buffer.from("someone@other.example").toString("base64url")}.${real.split(".")[1]}`;

  for (const response of [
    await POST(new Request(link(forged), { method: "POST" })),
    await GET(new Request(link(forged))),
    await POST(
      new Request("http://localhost/api/unsubscribe", { method: "POST" }),
    ),
  ]) {
    expect(response.status).toBe(400);
    errorResponse.parse(await response.json());
  }
  expect(await isSuppressed("someone@other.example")).toBe(false);
});
