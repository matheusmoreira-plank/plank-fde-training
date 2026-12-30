import { beforeEach, describe, expect, test, vi } from "vitest";
import { recordInbound, setOptedOut } from "@/lib/channels";
import { query } from "@/lib/db";
import {
  deliver,
  MAX_SEND_ATTEMPTS,
  queueOutbound,
  recordStatus,
  SendFailed,
} from "@/lib/outbound";

// A stand-in for Twilio's Messaging API: each send gets the next scripted
// answer, and each request is kept.
const twilio = vi.hoisted(() => ({
  accountSid: "AC123" as string | undefined,
  authToken: "token" as string | undefined,
  smsFrom: "+15105550100" as string | undefined,
  whatsappFrom: "whatsapp:+15105550100" as string | undefined,
  whatsappTemplate: undefined as string | undefined,
  apiUrl: "https://twilio.test",
}));
vi.mock("@/lib/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/config")>();
  return {
    config: { ...actual.config, appUrl: "https://workbot.example", twilio },
  };
});

const answers: Response[] = [];
const sent: URLSearchParams[] = [];
const standIn = vi.fn(
  async (_url: string | URL | Request, init?: RequestInit) => {
    sent.push(new URLSearchParams(String(init?.body)));
    const next = answers.shift();
    if (!next) throw new Error("No scripted answer.");
    return next;
  },
) as unknown as typeof fetch;

const accepted = (sid: string) =>
  Response.json({ sid, status: "queued" }, { status: 201 });
const failure = (status: number, code?: number) =>
  Response.json({ code, message: "No" }, { status });

beforeEach(async () => {
  await query("delete from outbound");
  await query("delete from channels");
  answers.length = 0;
  sent.length = 0;
  Object.assign(twilio, {
    accountSid: "AC123",
    authToken: "token",
    whatsappTemplate: undefined,
  });
});

async function queued(channel: "sms" | "whatsapp" = "sms", key = "SM-in-1") {
  await recordInbound(channel, "+15105550142");
  return queueOutbound({
    key,
    channel,
    address: "+15105550142",
    body: "Hello",
  });
}

describe("deliver", () => {
  test("sends once: a message with the provider's id is never sent again", async () => {
    const message = await queued();
    answers.push(accepted("SM-out-1"));

    expect(await deliver(message.id, { fetch: standIn })).toMatchObject({
      status: "accepted",
      providerId: "SM-out-1",
    });
    expect(await deliver(message.id, { fetch: standIn })).toMatchObject({
      providerId: "SM-out-1",
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].get("StatusCallback")).toBe(
      "https://workbot.example/api/webhooks/twilio/status",
    );
    // A queue under the same key is the same message.
    expect((await queued()).id).toBe(message.id);
  });

  test("2 sends at once reach Twilio once", async () => {
    const message = await queued();
    answers.push(accepted("SM-out-1"), accepted("SM-out-2"));

    const results = await Promise.allSettled([
      deliver(message.id, { fetch: standIn }),
      deliver(message.id, { fetch: standIn }),
    ]);

    expect(sent).toHaveLength(1);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    const [row] = await query(`select provider_id from outbound`);
    expect(row.provider_id).toBe("SM-out-1");
  });

  test("retries a 503 and a 429, reports each, and fails for good after the last", async () => {
    const message = await queued();
    for (let attempt = 1; attempt < MAX_SEND_ATTEMPTS; attempt++) {
      answers.push(failure(attempt % 2 ? 503 : 429));
      const error = await deliver(message.id, { fetch: standIn }).catch(
        (e) => e,
      );
      expect(error).toBeInstanceOf(SendFailed);
      expect(error.final).toBe(false);
      const [row] = await query(`select status, error from outbound`);
      expect(row).toMatchObject({ status: "queued" });
      expect(String(row.error)).toContain(`attempt ${attempt}`);
    }
    answers.push(failure(503));
    await expect(deliver(message.id, { fetch: standIn })).rejects.toMatchObject(
      {
        final: true,
      },
    );
    const [row] = await query(`select status, error, attempts from outbound`);
    expect(row).toMatchObject({
      status: "failed",
      attempts: MAX_SEND_ATTEMPTS,
    });
    expect(String(row.error)).toContain(`after ${MAX_SEND_ATTEMPTS} attempts`);
  });

  test("fails for good, with Twilio's code, on an invalid number", async () => {
    const message = await queued();
    answers.push(failure(400, 21211));

    await expect(deliver(message.id, { fetch: standIn })).rejects.toMatchObject(
      {
        final: true,
        message: expect.stringContaining("21211"),
      },
    );
  });

  test("on WhatsApp, writes freely inside the window, and outside it only the template, or not at all", async () => {
    const inside = await queued("whatsapp", "SM-a");
    answers.push(accepted("SM-out-a"));
    await deliver(inside.id, { fetch: standIn });
    expect(sent[0].get("Body")).toBe("Hello");
    expect(sent[0].get("To")).toBe("whatsapp:+15105550142");

    await query(
      `update channels set last_inbound_at = now() - interval '25 hours'`,
    );
    const outside = await queueOutbound({
      key: "SM-b",
      channel: "whatsapp",
      address: "+15105550142",
      body: "Hello again",
    });
    await expect(deliver(outside.id, { fetch: standIn })).rejects.toMatchObject(
      {
        message: expect.stringContaining("24-hour window"),
      },
    );
    expect(sent).toHaveLength(1);

    twilio.whatsappTemplate = "HX123";
    const templated = await queueOutbound({
      key: "SM-c",
      channel: "whatsapp",
      address: "+15105550142",
      body: "Hello again",
    });
    answers.push(accepted("SM-out-c"));
    expect(await deliver(templated.id, { fetch: standIn })).toMatchObject({
      template: "HX123",
    });
    expect(sent[1].get("ContentSid")).toBe("HX123");
    expect(sent[1].get("Body")).toBeNull();
  });

  test("sends nothing to an address that sent STOP, or without an account", async () => {
    const message = await queued();
    await setOptedOut("sms", "+15105550142", true);
    await expect(deliver(message.id, { fetch: standIn })).rejects.toMatchObject(
      {
        message: expect.stringContaining("STOP"),
      },
    );

    await setOptedOut("sms", "+15105550142", false);
    twilio.accountSid = undefined;
    const other = await queueOutbound({
      key: "SM-d",
      channel: "sms",
      address: "+15105550142",
      body: "Hi",
    });
    await expect(deliver(other.id, { fetch: standIn })).rejects.toThrow(
      "no Twilio account is configured",
    );
    expect(sent).toHaveLength(0);
  });

  test("records Twilio's status, which never goes back", async () => {
    const message = await queued();
    answers.push(accepted("SM-out-1"));
    await deliver(message.id, { fetch: standIn });

    expect(await recordStatus("SM-out-1", "delivered")).toBe(true);
    expect(await recordStatus("SM-out-1", "sent")).toBe(false);
    const [row] = await query(`select status from outbound`);
    expect(row.status).toBe("delivered");
  });
});
