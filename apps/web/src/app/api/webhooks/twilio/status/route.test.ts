import { describe, expect, test, vi } from "vitest";
import { query } from "@/lib/db";
import { twilioSignature } from "@/lib/twilio";
import { POST } from "./route";

vi.mock("@/lib/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/config")>();
  return {
    config: {
      ...actual.config,
      appUrl: "https://workbot.example",
      twilio: { ...actual.config.twilio, authToken: "test-token" },
    },
  };
});

const URL = "https://workbot.example/api/webhooks/twilio/status";

function post(params: Record<string, string>, signature: string | null) {
  return POST(
    new Request(URL, {
      method: "POST",
      headers: signature ? { "x-twilio-signature": signature } : {},
      body: new URLSearchParams(params).toString(),
    }),
  );
}

describe("/api/webhooks/twilio/status", () => {
  test("POST records Twilio's word on a message it signed, and refuses an unsigned one", async () => {
    await query(`delete from outbound`);
    await query(
      `insert into outbound (key, channel, address, body, status, provider_id)
       values ('SM-in', 'sms', '+15105550142', 'Hi', 'accepted', 'SM-out')`,
    );
    const params = {
      MessageSid: "SM-out",
      MessageStatus: "undelivered",
      ErrorCode: "30003",
    };

    expect((await post(params, null)).status).toBe(401);
    const response = await post(
      params,
      twilioSignature("test-token", URL, params),
    );

    expect(response.status).toBe(204);
    const [row] = await query(`select status, error from outbound`);
    expect(row).toEqual({ status: "undelivered", error: "Twilio error 30003" });
  });
});
