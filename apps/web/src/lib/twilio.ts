import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "@/lib/config";

// Twilio, for SMS and WhatsApp (Day 32). Twilio signs each webhook request:
// an HMAC-SHA1 keyed with the account's auth token over the exact URL it
// called, followed by each form parameter, name then value, sorted by name,
// in base64, in X-Twilio-Signature. Behind a proxy the server sees another
// URL, so the check runs over the public one, from APP_URL. Sends go
// through the Messaging API, each with a status callback.

export type Params = Record<string, string>;

export function twilioSignature(
  token: string,
  url: string,
  params: Params,
): string {
  const data = Object.keys(params)
    .sort()
    .reduce((text, name) => text + name + params[name], url);
  return createHmac("sha1", token).update(data, "utf8").digest("base64");
}

export function validTwilio(
  token: string,
  url: string,
  params: Params,
  signature: string | null,
): boolean {
  if (!signature) return false;
  const expected = Buffer.from(twilioSignature(token, url, params));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

// A form body's fields, each name once, as Twilio sends them.
export function formParams(body: string): Params {
  return Object.fromEntries(new URLSearchParams(body));
}

export class TwilioError extends Error {
  constructor(
    // The HTTP status, or 0 when the request never reached Twilio.
    readonly status: number,
    // Twilio's own error code, such as 21211 for an invalid number.
    readonly code: number | undefined,
    message: string,
  ) {
    super(message);
    this.name = "TwilioError";
  }

  // Whether a retry can help: a 429, a 5xx or no connection.
  get passing(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

export class NoTwilioAccount extends Error {
  constructor() {
    super("no Twilio account is configured");
    this.name = "NoTwilioAccount";
  }
}

export type TwilioMessage = {
  from: string;
  to: string;
  body?: string;
  // An approved template, by its Content SID, in place of a body.
  contentSid?: string;
  statusCallback: string;
};

// Sends one message through the Messaging API, and gives its SID and the
// status Twilio gave it.
export async function sendTwilio(
  message: TwilioMessage,
  { fetch: send = fetch }: { fetch?: typeof fetch } = {},
): Promise<{ sid: string; status: string }> {
  const { accountSid, authToken, apiUrl } = config.twilio;
  if (!accountSid || !authToken) throw new NoTwilioAccount();
  const form = new URLSearchParams({
    From: message.from,
    To: message.to,
    StatusCallback: message.statusCallback,
  });
  if (message.contentSid) form.set("ContentSid", message.contentSid);
  else form.set("Body", message.body ?? "");
  let response: Response;
  try {
    response = await send(
      `${apiUrl}/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
      {
        method: "POST",
        headers: {
          authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: form.toString(),
        signal: AbortSignal.timeout(15_000),
      },
    );
  } catch (cause) {
    throw new TwilioError(
      0,
      undefined,
      `Twilio couldn't be reached: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
  const body = (await response.json().catch(() => ({}))) as {
    sid?: string;
    status?: string;
    code?: number;
    message?: string;
  };
  if (!response.ok || !body.sid) {
    throw new TwilioError(
      response.status,
      body.code,
      `Twilio answered ${response.status}${body.code ? ` (${body.code})` : ""}: ${body.message ?? "no message"}`,
    );
  }
  return { sid: body.sid, status: body.status ?? "queued" };
}

// Where Twilio reports each message's status.
export const statusCallbackUrl = () =>
  `${config.appUrl}/api/webhooks/twilio/status`;
export const webhookUrl = () => `${config.appUrl}/api/webhooks/twilio`;
