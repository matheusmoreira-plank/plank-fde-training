import { inngest } from "@/inngest/client";
import { channelMessageReceived, documentReceived } from "@/inngest/events";
import {
  claimSendBack,
  type DeadLetter,
  releaseSendBack,
} from "@/lib/dead-letters";
import { query } from "@/lib/db";
import { redeliver } from "@/lib/events";

// Sends a dead letter back, once, after an admin fixed or accepted its
// cause. A run's event goes to the engine again under a new id, since the
// engine drops a repeat of an event's id for a day, and the original id was
// the document's, or the provider's message id; a document is made
// claimable again first. An event a consumer dead-lettered is handed to
// that consumer once more. A send back that fails gives the claim back.
export async function sendBack(
  id: string,
  by: string,
): Promise<{ ok: true; letter: DeadLetter } | { ok: false; error: string }> {
  const letter = await claimSendBack(id, by);
  if (!letter)
    return { ok: false, error: "That letter was sent back already." };
  try {
    const data = (letter.event.data ?? {}) as Record<string, unknown>;
    if (letter.source === "document-approval") {
      await query(
        `update inbox set run_id = null, status = 'received', error = null,
           updated_at = now()
         where id = $1 and status = 'failed' and request_id is null`,
        [data.id],
      );
      await inngest.send(
        documentReceived.create(documentReceived.schema.parse(data), {
          id: `received-${String(data.id)}:back-${letter.id}`,
        }),
      );
    } else if (letter.source === "channel-reply") {
      await inngest.send(
        channelMessageReceived.create(
          channelMessageReceived.schema.parse(data),
          { id: `${String(data.id)}:back-${letter.id}` },
        ),
      );
    } else if (letter.source.startsWith("events/")) {
      await redeliver(
        letter.source.slice("events/".length),
        Number(letter.event.id),
      );
    } else {
      throw new Error(`Nothing sends back a letter from ${letter.source}.`);
    }
    return { ok: true, letter };
  } catch (cause) {
    await releaseSendBack(letter.id);
    return {
      ok: false,
      error: cause instanceof Error ? cause.message : String(cause),
    };
  }
}
