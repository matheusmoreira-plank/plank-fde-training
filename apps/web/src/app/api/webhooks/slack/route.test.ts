import { createHmac } from "node:crypto";
import { describe, expect, test, vi } from "vitest";

const slack = vi.hoisted(() => ({
  botToken: undefined as string | undefined,
  signingSecret: undefined as string | undefined,
}));
vi.mock("@/lib/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/config")>();
  return { config: { ...actual.config, slack } };
});
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: vi.fn(),
}));

const { POST } = await import("./route");

function post(body: string, secret?: string) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = secret
    ? `v0=${createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex")}`
    : "v0=0000";
  return POST(
    new Request("https://workbot.example/api/webhooks/slack", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-slack-request-timestamp": timestamp,
        "x-slack-signature": signature,
      },
      body,
    }),
  );
}

const check = JSON.stringify({ type: "url_verification", challenge: "c-123" });

describe("/api/webhooks/slack", () => {
  test("POST answers 503 until Slack is configured", async () => {
    const response = await post(check, "secret");
    expect(response.status).toBe(503);
  });

  test("POST answers Slack's URL check, and refuses an unsigned event", async () => {
    Object.assign(slack, { botToken: "xoxb-test", signingSecret: "secret" });

    const checked = await post(check, "secret");
    expect(checked.status).toBe(200);
    expect(await checked.text()).toContain("c-123");

    const unsigned = await post(check);
    expect(unsigned.status).toBe(401);
  });
});
