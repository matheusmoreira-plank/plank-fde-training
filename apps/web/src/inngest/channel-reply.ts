import { inngest } from "@/inngest/client";
import { channelMessageReceived } from "@/inngest/events";
import { learn } from "@/lib/assistant";
import { channelTurn, receive } from "@/lib/channel-turn";
import { listMemories } from "@/lib/memory";
import { deliver, queueOutbound, SendFailed } from "@/lib/outbound";
import { modelFor } from "@/lib/routing";
import { withTrace } from "@/lib/tracing";

// A reply on SMS or WhatsApp (Day 32). The webhook only checks the message
// and sends it here under Twilio's message id, as a model's turn takes
// longer than Twilio waits. The steps: the message received, the turn, the
// reply queued in the outbound table, the send, and the memories from the
// exchange (Day 10). A send that fails for a passing reason is retried by
// the engine; one that fails for good is recorded on the reply, which
// /admin/channels shows, and the run goes on to the memories.
export const channelReply = inngest.createFunction(
  {
    id: "channel-reply",
    name: "Reply on a channel",
    retries: 4,
    triggers: [channelMessageReceived],
  },
  async ({ event, step }) => {
    const inbound = event.data;
    const received = await step.run("receive", () => receive(inbound));
    if (received.kind === "silent") return { status: "silent" as const };

    const reply =
      received.kind === "reply"
        ? { text: received.text, exchange: undefined, memoryKey: undefined }
        : await step.run("turn", () =>
            withTrace(
              {
                tenant: received.person.replace(/^(user|visitor):/, ""),
                name: `channel/${inbound.channel}`,
              },
              () => channelTurn(inbound, received),
            ),
          );

    const queued = await step.run("queue", async () => {
      const message = await queueOutbound({
        key: inbound.id,
        channel: inbound.channel,
        address: inbound.address,
        body: reply.text,
      });
      return message.id;
    });

    const sent = await step.run("send", async () => {
      try {
        const message = await deliver(queued);
        return { status: message.status, error: message.error };
      } catch (cause) {
        // A failure for good is on the reply's row already.
        if (cause instanceof SendFailed && cause.final) {
          return { status: "failed" as const, error: cause.message };
        }
        throw cause;
      }
    });

    const { exchange, memoryKey } = reply;
    if (exchange && memoryKey) {
      await step.run("memory", () =>
        withTrace({ tenant: memoryKey, name: "chat/memory" }, async () => {
          const known = await listMemories(memoryKey);
          await learn(
            modelFor("extract"),
            memoryKey,
            exchange,
            known.map((entry) => entry.text),
          );
        }),
      );
    }
    return sent;
  },
);
