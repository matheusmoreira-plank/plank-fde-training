import type { UIMessage } from "ai";
import { describe, expect, test } from "vitest";
import {
  loadConversation,
  mergeConversation,
  saveConversation,
} from "@/lib/history";

const message = (id: string, text: string, channel?: string): UIMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
  ...(channel ? { metadata: { channel } } : {}),
});

describe("the conversations on the server", () => {
  test("keep a person's conversation, and refuse another's save over it", async () => {
    const id = crypto.randomUUID();
    expect(await saveConversation(id, "visitor:a", [message("m1", "Hi")])).toBe(
      true,
    );

    expect(
      await saveConversation(id, "visitor:b", [message("x", "Overwritten")]),
    ).toBe(false);
    expect(await loadConversation(id, "visitor:a")).toEqual([
      message("m1", "Hi"),
    ]);
    expect(await loadConversation(id, "visitor:b")).toBeUndefined();
    expect(await loadConversation("not-a-uuid", "visitor:a")).toBeUndefined();
  });

  test("2 turns saved at once both survive, each exchange whole", async () => {
    const id = crypto.randomUUID();
    const start = [message("m1", "Hi")];
    await saveConversation(id, "visitor:a", start);

    // Both turns started from the same copy.
    await Promise.all([
      saveConversation(id, "visitor:a", [
        ...start,
        message("w1", "Web question"),
        message("w2", "Web answer"),
      ]),
      saveConversation(id, "visitor:a", [
        ...start,
        message("s1", "WhatsApp question", "whatsapp"),
        message("s2", "WhatsApp answer", "whatsapp"),
      ]),
    ]);

    const ids = (await loadConversation(id, "visitor:a"))?.map(
      (each) => each.id,
    );
    expect(ids).toHaveLength(5);
    expect(ids?.[0]).toBe("m1");
    expect(ids?.indexOf("w2")).toBe((ids?.indexOf("w1") ?? 0) + 1);
    expect(ids?.indexOf("s2")).toBe((ids?.indexOf("s1") ?? 0) + 1);
  });

  test("a turn starts from the server's copy, then what the browser has that it lacks", () => {
    const stored = [
      message("m1", "Where is my order?"),
      message("w1", "Any news?", "whatsapp"),
    ];
    const browser = [
      message("m1", "Where is my order?"),
      message("m2", "And the invoice?"),
    ];

    expect(mergeConversation(stored, browser).map((each) => each.id)).toEqual([
      "m1",
      "w1",
      "m2",
    ]);
    expect(mergeConversation(undefined, browser)).toEqual(browser);
  });
});
