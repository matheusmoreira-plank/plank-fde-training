import { io } from "next/cache";
import {
  OUTBOUND_STATUSES,
  type OutboundMessage,
  outboundMessage,
  type OutsideChannel,
  WHATSAPP_WINDOW_MS,
} from "@/lib/channel-model";
import { senderOf } from "@/lib/channels";
import { config } from "@/lib/config";
import { query } from "@/lib/db";
import {
  NoTwilioAccount,
  sendTwilio,
  statusCallbackUrl,
  TwilioError,
} from "@/lib/twilio";

// The replies a channel sends (Day 32). Each is queued under the key of the
// message it answers, so a workflow's retry queues it once, and sent by
// deliver, which never sends again a message that already has the
// provider's id. A 429, a 5xx or no connection is recorded and retried, up
// to MAX_SEND_ATTEMPTS; anything else fails for good with the provider's
// code. A send can crash after Twilio accepts it but before its id is
// stored, and a retry would then send it again: storing the id is the next
// statement after the call, which keeps that window small but doesn't close
// it.

export const MAX_SEND_ATTEMPTS = 4;

const COLUMNS = `id, key, channel, address, body, status,
  provider_id as "providerId", template, error, attempts,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    as "createdAt"`;

// Why a send failed, and whether a retry can help.
export class SendFailed extends Error {
  constructor(
    message: string,
    readonly final: boolean,
  ) {
    super(message);
    this.name = "SendFailed";
  }
}

export async function queueOutbound(input: {
  key: string;
  channel: OutsideChannel;
  address: string;
  body: string;
}): Promise<OutboundMessage> {
  const [row] = await query(
    `with added as (
       insert into outbound (key, channel, address, body)
       values ($1, $2, $3, $4)
       on conflict (key) do nothing
       returning ${COLUMNS}
     )
     select * from added
     union all
     select ${COLUMNS} from outbound
     where key = $1 and not exists (select 1 from added)`,
    [input.key, input.channel, input.address, input.body],
  );
  return outboundMessage.parse(row);
}

export async function getOutbound(
  id: string,
): Promise<OutboundMessage | undefined> {
  if (!outboundMessage.shape.id.safeParse(id).success) return undefined;
  const [row] = await query(`select ${COLUMNS} from outbound where id = $1`, [
    id,
  ]);
  return row ? outboundMessage.parse(row) : undefined;
}

export async function listOutbound(): Promise<OutboundMessage[]> {
  await io();
  const rows = await query(
    `select ${COLUMNS} from outbound order by created_at desc limit 100`,
  );
  return rows.map((row) => outboundMessage.parse(row));
}

async function fail(id: string, reason: string): Promise<never> {
  await query(
    `update outbound set status = 'failed', error = $2, sending_until = null,
       updated_at = now()
     where id = $1 and provider_id is null`,
    [id, reason],
  );
  throw new SendFailed(reason, true);
}

// Sends a queued reply, once. It returns the message as stored, and throws
// SendFailed: final for a reason a retry can't fix, else for the workflow
// to retry.
export async function deliver(
  id: string,
  { fetch: send }: { fetch?: typeof fetch } = {},
): Promise<OutboundMessage> {
  const message = await getOutbound(id);
  if (!message) throw new SendFailed(`No outbound message ${id}.`, true);
  // Twilio took it already, or it failed for good: nothing is sent again.
  if (message.providerId || message.status === "failed") return message;

  const from = await senderOf(message.channel, message.address);
  if (from?.optedOut) {
    return fail(id, "the address sent STOP, and hasn't sent START since");
  }
  // WhatsApp's 24-hour window, which the customer's last message opened.
  let template: string | undefined;
  if (message.channel === "whatsapp") {
    const last = from?.lastInboundAt ? Date.parse(from.lastInboundAt) : 0;
    if (Date.now() - last > WHATSAPP_WINDOW_MS) {
      template = config.twilio.whatsappTemplate;
      if (!template) {
        return fail(
          id,
          "outside WhatsApp's 24-hour window, and no approved template is configured (TWILIO_WHATSAPP_TEMPLATE)",
        );
      }
    }
  }
  if (message.channel === "slack") {
    return fail(id, "a Slack reply posts in its thread, not through here");
  }
  const number =
    message.channel === "whatsapp"
      ? config.twilio.whatsappFrom
      : config.twilio.smsFrom;
  if (config.twilio.accountSid && !number) {
    return fail(
      id,
      `no number to send from is configured (TWILIO_${message.channel === "whatsapp" ? "WHATSAPP" : "SMS"}_FROM)`,
    );
  }

  // The send claims the message first, in one statement, so a second
  // deliver at the same moment finds it held and sends nothing. A claim
  // that a crash left lapses after a minute.
  const [claimed] = await query(
    `update outbound set attempts = attempts + 1,
       sending_until = now() + interval '1 minute', updated_at = now()
     where id = $1 and provider_id is null and status <> 'failed'
       and (sending_until is null or sending_until < now())
     returning attempts`,
    [id],
  );
  if (!claimed) {
    throw new SendFailed("another send of this reply is in flight", false);
  }
  const attempts = Number(claimed.attempts);
  try {
    const sent = await sendTwilio(
      {
        from: number ?? "",
        to:
          message.channel === "whatsapp"
            ? `whatsapp:${message.address}`
            : message.address,
        ...(template ? { contentSid: template } : { body: message.body }),
        statusCallback: statusCallbackUrl(),
      },
      { fetch: send },
    );
    const [row] = await query(
      `update outbound set provider_id = $2, status = 'accepted',
         template = $3, error = null, sending_until = null, updated_at = now()
       where id = $1 and provider_id is null
       returning ${COLUMNS}`,
      [id, sent.sid, template ?? null],
    );
    return row
      ? outboundMessage.parse(row)
      : ((await getOutbound(id)) ?? message);
  } catch (cause) {
    if (cause instanceof NoTwilioAccount) return fail(id, cause.message);
    if (!(cause instanceof TwilioError)) throw cause;
    if (cause.passing && attempts < MAX_SEND_ATTEMPTS) {
      await query(
        `update outbound set error = $2, sending_until = null,
           updated_at = now()
         where id = $1`,
        [id, `attempt ${attempts}: ${cause.message}`],
      );
      throw new SendFailed(cause.message, false);
    }
    return fail(
      id,
      cause.passing
        ? `after ${attempts} attempts: ${cause.message}`
        : cause.message,
    );
  }
}

// Twilio's word on a message, from its status callback. A status never
// goes back, as callbacks can arrive out of order.
const RANK = ["queued", "accepted", "sent", "delivered"];

export function statusOf(
  twilio: string,
): OutboundMessage["status"] | undefined {
  if (twilio === "sending") return "accepted";
  if (twilio === "read") return "delivered";
  return (OUTBOUND_STATUSES as readonly string[]).includes(twilio)
    ? (twilio as OutboundMessage["status"])
    : undefined;
}

export async function recordStatus(
  providerId: string,
  twilio: string,
  errorCode?: string,
): Promise<boolean> {
  const status = statusOf(twilio);
  if (!status) return false;
  const rows = await query(
    `update outbound set status = $2,
       error = coalesce($3, error), updated_at = now()
     where provider_id = $1
       and (status not in ('failed', 'undelivered', 'delivered')
         or $2 in ('failed', 'undelivered'))
       and coalesce(array_position($4::text[], $2), 99)
         >= coalesce(array_position($4::text[], status), 0)
     returning id`,
    [providerId, status, errorCode ? `Twilio error ${errorCode}` : null, RANK],
  );
  return rows.length > 0;
}
