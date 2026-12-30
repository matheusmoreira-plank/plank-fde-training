import { inngest } from "@/inngest/client";
import { channelMessageReceived } from "@/inngest/events";
import { config } from "@/lib/config";
import { recordStatus } from "@/lib/outbound";
import {
  formParams,
  statusCallbackUrl,
  validTwilio,
  webhookUrl,
} from "@/lib/twilio";

// Twilio's 2 webhooks (Day 32): a message in, and a sent message's status.
// Each checks Twilio's signature over the public URL and the form's fields
// before it reads them, and answers at once: a message goes to the
// channel-reply workflow under Twilio's message id, so a redelivery is the
// same run, and the reply is the empty TwiML Twilio expects.

export const EMPTY_TWIML =
  '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';

export type WebhookResult =
  | { status: 200; twiml: string }
  | { status: 204 }
  | { status: 401 | 400 | 503; error: string };

function checked(
  url: string,
  body: string,
  signature: string | null,
): Record<string, string> | WebhookResult {
  const token = config.twilio.authToken;
  if (!token) {
    return { status: 503, error: "No Twilio auth token is configured." };
  }
  const params = formParams(body);
  if (!validTwilio(token, url, params, signature)) {
    return { status: 401, error: "The signature doesn't match the request." };
  }
  return params;
}

const isResult = (value: unknown): value is WebhookResult =>
  typeof value === "object" &&
  value !== null &&
  "status" in value &&
  typeof (value as { status: unknown }).status === "number";

export async function receiveTwilioMessage(
  body: string,
  signature: string | null,
): Promise<WebhookResult> {
  const params = checked(webhookUrl(), body, signature);
  if (isResult(params)) return params;
  const { From: from, MessageSid: id, Body: text = "" } = params;
  if (!from || !id)
    return { status: 400, error: "From and MessageSid are required." };
  const whatsapp = from.startsWith("whatsapp:");
  await inngest.send(
    channelMessageReceived.create(
      {
        channel: whatsapp ? "whatsapp" : "sms",
        address: whatsapp ? from.slice("whatsapp:".length) : from,
        text,
        id,
        receivedAt: new Date().toISOString(),
      },
      { id },
    ),
  );
  return { status: 200, twiml: EMPTY_TWIML };
}

export async function receiveTwilioStatus(
  body: string,
  signature: string | null,
): Promise<WebhookResult> {
  const params = checked(statusCallbackUrl(), body, signature);
  if (isResult(params)) return params;
  const { MessageSid: id, MessageStatus: status, ErrorCode: code } = params;
  if (!id || !status) {
    return { status: 400, error: "MessageSid and MessageStatus are required." };
  }
  await recordStatus(id, status, code || undefined);
  return { status: 204 };
}
