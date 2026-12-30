import { beforeEach, describe, expect, test, vi } from "vitest";
import { inngest } from "@/inngest/client";
import { twilioSignature } from "@/lib/twilio";
import { POST } from "./route";
import { errorResponse } from "./types";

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

const send = vi.spyOn(inngest, "send");
const URL = "https://workbot.example/api/webhooks/twilio";

function post(params: Record<string, string>, signature?: string) {
  return POST(
    // The server sees an internal address; the signature covers the public one.
    new Request("http://10.0.0.7:3000/api/webhooks/twilio", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        ...(signature !== undefined && { "x-twilio-signature": signature }),
      },
      body: new URLSearchParams(params).toString(),
    }),
  );
}

const whatsapp = {
  MessageSid: "SM123",
  From: "whatsapp:+15105550142",
  To: "whatsapp:+15105550100",
  Body: "Where is my order?",
};

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({ ids: ["event-1"] });
});

describe("/api/webhooks/twilio", () => {
  test("POST hands a signed message to the workflow under Twilio's id, and answers empty TwiML", async () => {
    const response = await post(
      whatsapp,
      twilioSignature("test-token", URL, whatsapp),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/xml");
    expect(await response.text()).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Response></Response>',
    );
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "SM123",
        name: "channel/message.received",
        data: {
          channel: "whatsapp",
          address: "+15105550142",
          text: "Where is my order?",
          id: "SM123",
          receivedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
        },
      }),
    );
  });

  test.each([
    ["no signature", undefined],
    [
      "a signature of other fields",
      twilioSignature("test-token", URL, { ...whatsapp, Body: "Hi" }),
    ],
    ["a signature with another token", twilioSignature("other", URL, whatsapp)],
  ])("POST with %s answers 401 and does nothing", async (_, signature) => {
    const response = await post(whatsapp, signature);

    expect(response.status).toBe(401);
    errorResponse.parse(await response.json());
    expect(send).not.toHaveBeenCalled();
  });

  test("POST without From or MessageSid, signed, answers 400", async () => {
    const params = { Body: "Hi" };
    const response = await post(
      params,
      twilioSignature("test-token", URL, params),
    );
    expect(response.status).toBe(400);
  });
});
