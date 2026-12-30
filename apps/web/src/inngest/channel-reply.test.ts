import { InngestTestEngine } from "@inngest/test";
import type { UIMessage } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { channelReply } from "@/inngest/channel-reply";
import { LINKED } from "@/lib/channel-turn";
import { linkCode } from "@/lib/channels";
import { query } from "@/lib/db";
import {
  promptsOf,
  streamModel,
  textStep,
  toolStep,
} from "@/lib/fixtures/stream-model";
import { loadConversation, saveConversation } from "@/lib/history";

// The chat task's model is scripted for each test; the side tasks' fails,
// which costs only the memories. No Twilio account is configured, so each
// reply fails to leave the machine, with that reason on its row.
const scripted: { chat?: MockLanguageModelV4 } = {};
vi.mock("@/lib/routing", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/routing")>()),
  modelFor: (task: string) => {
    if (task === "chat" && scripted.chat) return scripted.chat;
    return new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("No side model in this test.");
      },
    });
  },
}));
vi.mock("@/lib/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/config")>();
  return {
    config: {
      ...actual.config,
      twilio: { ...actual.config.twilio, accountSid: undefined },
    },
  };
});

const PHONE = "+15105550142";

function message(text: string, id: string) {
  return [
    {
      name: "channel/message.received",
      data: { channel: "whatsapp", address: PHONE, text, id },
    },
  ] as [{ name: string; data: Record<string, string> }];
}

const run = (text: string, id: string) =>
  new InngestTestEngine({ function: channelReply }).execute({
    events: message(text, id),
  });

const web = (
  id: string,
  role: "user" | "assistant",
  text: string,
): UIMessage => ({
  id,
  role,
  parts: [{ type: "text", text }],
});

// A conversation started on the web, and linked to the phone.
async function startedOnTheWeb() {
  const conversation = crypto.randomUUID();
  await saveConversation(conversation, "visitor:v1", [
    web("w1", "user", "Where is order SO-58214?"),
    web("w2", "assistant", "SO-58214 left the Porto warehouse on Monday."),
  ]);
  const { code } = await linkCode("visitor:v1", conversation);
  const linked = await run(`link ${code}`, "SM-link");
  expect(linked.result).toMatchObject({ status: "failed" });
  return conversation;
}

beforeEach(async () => {
  for (const table of [
    "channels",
    "link_codes",
    "outbound",
    "conversations",
    "requests",
  ]) {
    await query(`delete from ${table}`);
  }
  scripted.chat = undefined;
});

describe("channel-reply", () => {
  test("a conversation started on the web and continued on WhatsApp keeps its context", async () => {
    const conversation = await startedOnTheWeb();
    scripted.chat = streamModel(textStep("It should arrive on *Thursday*."));

    const { result } = await run("When will it arrive?", "SM-2");

    // The web's turns reached the model.
    expect(promptsOf(scripted.chat)[0]).toContain(
      "SO-58214 left the Porto warehouse",
    );
    expect(promptsOf(scripted.chat)[0]).toContain(
      "You are answering on WhatsApp",
    );
    const stored = await loadConversation(conversation, "visitor:v1");
    expect(stored?.map((each) => [each.id, each.metadata ?? null])).toEqual([
      ["w1", null],
      ["w2", null],
      ["SM-2", { channel: "whatsapp" }],
      [expect.any(String), { channel: "whatsapp" }],
    ]);
    // The reply never left: no Twilio account is configured.
    expect(result).toEqual({
      status: "failed",
      error: "no Twilio account is configured",
    });
    const replies = await query(
      `select key, body, status, error from outbound order by created_at`,
    );
    expect(replies).toEqual([
      expect.objectContaining({
        key: "SM-link",
        body: LINKED,
        status: "failed",
      }),
      expect.objectContaining({
        key: "SM-2",
        body: "It should arrive on *Thursday*.",
        error: "no Twilio account is configured",
      }),
    ]);
  });

  test("a customer who asks for a person gets a request with the transcript, and the next turn knows", async () => {
    await startedOnTheWeb();
    const reason = `The box arrived damaged: ${"the corner is crushed and two monitors are cracked, ".repeat(3)}and the customer wants replacements.`;
    scripted.chat = streamModel(
      toolStep("hand_off", { reason }),
      textStep("I've passed this to our team, who will reply here."),
      textStep("Yes, it was filed, and someone will reply here."),
    );

    await run(
      "My delivery arrived damaged. I want to talk to a person.",
      "SM-3",
    );
    await run("Did you file it?", "SM-4");

    const [request] = await query(
      `select title, details, team, priority from requests`,
    );
    expect(request.team).toBe("support");
    expect(String(request.title).length).toBeLessThanOrEqual(120);
    expect(request.details).toContain(`Reason: ${reason}`);
    expect(request.details).toContain(`Reply on WhatsApp to ${PHONE}.`);
    expect(request.details).toContain(
      "Customer (the web chat): Where is order SO-58214?",
    );
    expect(request.details).toContain(
      "Customer (WhatsApp): My delivery arrived damaged.",
    );
    // The next turn saw the tool's call and its result, not only the text.
    const next = promptsOf(scripted.chat)[2];
    expect(next).toContain('"toolName":"hand_off"');
    expect(next).toContain("Filed request");
    // A customer on WhatsApp is told so, and offered the hand-off.
    expect(promptsOf(scripted.chat)[0]).toContain("is a customer of");
  });

  test("STOP silences the address until START, and a sender who never linked has a conversation of their own", async () => {
    expect((await run("STOP", "SM-5")).result).toEqual({ status: "silent" });
    expect((await run("Hello?", "SM-6")).result).toEqual({ status: "silent" });
    await run("START", "SM-7");

    scripted.chat = streamModel(textStep("Hello! How can I help?"));
    await run("Hello?", "SM-8");
    const [sender] = await query(`select person, conversation from channels`);
    expect(sender.person).toBe(`whatsapp:${PHONE}`);
    expect(
      (await loadConversation(String(sender.conversation), `whatsapp:${PHONE}`))
        ?.length,
    ).toBe(2);
    expect(promptsOf(scripted.chat)[0]).not.toContain("SO-58214");
  });
});
