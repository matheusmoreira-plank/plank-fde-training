import { getToolName, isToolUIPart, type UIMessage } from "ai";
import { asOperator } from "../src/lib/acting";
import { answer, chatTools } from "../src/lib/assistant";
import { CHANNEL_LABELS, channelOf } from "../src/lib/channel-model";
import { channelTurn, receive } from "../src/lib/channel-turn";
import { linkCode } from "../src/lib/channels";
import { chatPrompt } from "../src/lib/chat";
import { closeDatabase, query } from "../src/lib/db";
import { handOffTool } from "../src/lib/handoff";
import { loadConversation, saveConversation } from "../src/lib/history";
import { deliver, queueOutbound, SendFailed } from "../src/lib/outbound";
import { toolsFor } from "../src/lib/tools";
import { withTrace } from "../src/lib/tracing";

// `pnpm channels`: one conversation across 2 channels, on the real model
// (Day 32). A visitor asks about a delivery in the web chat and takes a
// code; a phone sends "link <code>" on WhatsApp, a follow-up and a
// damaged-goods complaint. Every turn is real, through the same turn the
// workflow runs, and each reply is queued and sent as the workflow sends
// it: without a Twilio account, it fails with that reason, so nothing
// leaves the machine and nothing proves delivery. It prints the
// conversation as the web shows it, each tool call in place, the request
// a hand-off filed, and each reply's fate.

asOperator();
const PHONE = "+15105550142";

async function main() {
  const person = `visitor:${crypto.randomUUID()}`;
  const conversation = crypto.randomUUID();
  const ask =
    "Hi, my order SO-58214 hasn't arrived yet. How long does delivery usually take?";
  const question: UIMessage = {
    id: crypto.randomUUID(),
    role: "user",
    parts: [{ type: "text", text: ask }],
  };
  const prompt = await chatPrompt("rehearsal");
  const web = await withTrace(
    { tenant: "rehearsal", name: "channel/web" },
    () =>
      answer([question], {
        channel: "web",
        system: prompt.text,
        tools: chatTools([
          ...toolsFor("public"),
          handOffTool({
            channel: "web",
            conversation,
            transcript: () => [question],
          }),
        ]),
      }),
  );
  if (!web.ok) throw new Error(web.error);
  await saveConversation(conversation, person, [question, web.message]);
  const { code } = await linkCode(person, conversation);

  let n = 0;
  for (const text of [
    `link ${code}`,
    "Thanks. Can you check where it is now?",
    "Update: it just arrived, but the box is crushed and two monitors are cracked. I want replacements, please get me a person.",
  ]) {
    n += 1;
    const inbound = {
      channel: "whatsapp" as const,
      address: PHONE,
      text,
      id: `SM-rehearsal-${n}-${conversation.slice(0, 8)}`,
    };
    const received = await receive(inbound);
    const body =
      received.kind === "turn"
        ? (
            await withTrace(
              { tenant: "rehearsal", name: "channel/whatsapp" },
              () => channelTurn(inbound, received),
            )
          ).text
        : received.kind === "reply"
          ? received.text
          : undefined;
    if (!body) continue;
    const queued = await queueOutbound({
      key: inbound.id,
      channel: "whatsapp",
      address: PHONE,
      body,
    });
    await deliver(queued.id).catch((cause) => {
      if (!(cause instanceof SendFailed)) throw cause;
    });
  }

  console.log(`Conversation ${conversation}, as the web shows it:\n`);
  for (const message of (await loadConversation(conversation, person)) ?? []) {
    const via = CHANNEL_LABELS[channelOf(message)];
    for (const part of message.parts) {
      if (part.type === "text" && part.text.trim()) {
        console.log(
          `${message.role === "user" ? "Customer" : "WorkBot"} (${via}): ${part.text.trim()}\n`,
        );
      } else if (isToolUIPart(part)) {
        const output =
          "output" in part ? String(part.output).slice(0, 160) : "";
        console.log(
          `  [${via}] WorkBot called ${getToolName(part)}${output ? `: ${output}` : ""}\n`,
        );
      }
    }
  }
  const requests = await query(
    `select title, team, details from requests where details like $1`,
    [`%${conversation}%`],
  );
  console.log(`Hand-offs filed: ${requests.length}`);
  for (const request of requests) {
    console.log(
      `- ${request.title} (${request.team})\n  ${String(request.details).split("\n").slice(0, 3).join("\n  ")}`,
    );
  }
  const replies = await query(
    `select body, status, error from outbound where key like $1 order by created_at`,
    [`%${conversation.slice(0, 8)}`],
  );
  console.log("\nReplies on WhatsApp:");
  for (const reply of replies) {
    console.log(
      `- ${reply.status}: ${reply.error ?? "sent"} | ${String(reply.body).slice(0, 80)}`,
    );
  }
}

// tsx runs this file as CommonJS, which has no top-level await.
main()
  .catch((error: unknown) => {
    console.error(
      `Error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  })
  .finally(() => closeDatabase());
