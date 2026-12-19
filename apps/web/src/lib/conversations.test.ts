import type { UIMessage } from "ai";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  type Conversation,
  getConversations,
  getServerConversations,
  MAX_CONVERSATIONS,
  saveConversations,
  subscribe,
  titleOf,
  upsert,
} from "@/lib/conversations";

const KEY = "workbot.conversations";

// A localStorage that can refuse anything over a size, like a full one.
function fakeStorage(limit = Infinity) {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (value.length > limit) {
        throw new DOMException(
          "The quota has been exceeded.",
          "QuotaExceededError",
        );
      }
      items.set(key, value);
    },
  };
}

function question(id: string, text: string): UIMessage {
  return { id, role: "user", parts: [{ type: "text", text }] };
}

function conversation(id: string, title = `Chat ${id}`): Conversation {
  return { id, title, messages: [question(`${id}-1`, title)] };
}

let storage: ReturnType<typeof fakeStorage>;

beforeEach(() => {
  storage = fakeStorage();
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("window", new EventTarget());
});

describe("getConversations", () => {
  test("is empty before anything is saved, like the server's list", () => {
    expect(getConversations()).toEqual([]);
    expect(getServerConversations()).toEqual([]);
    expect(getServerConversations()).toBe(getServerConversations());
  });

  test("gives the same array while storage is unchanged", () => {
    saveConversations([conversation("a")]);

    const first = getConversations();
    expect(getConversations()).toBe(first);

    saveConversations([conversation("b"), ...first]);
    expect(getConversations()).not.toBe(first);
    expect(getConversations().map(({ id }) => id)).toEqual(["b", "a"]);
  });

  test("leaves out what it can't read", () => {
    storage.items.set(
      KEY,
      JSON.stringify([
        conversation("good"),
        { id: "no-messages", title: "Broken" },
        {
          id: "bad-role",
          title: "Bad",
          messages: [{ id: "1", role: "robot", parts: [] }],
        },
      ]),
    );
    expect(getConversations().map(({ id }) => id)).toEqual(["good"]);

    storage.items.set(KEY, "{not json");
    expect(getConversations()).toEqual([]);
  });

  test("is empty when storage is off", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new DOMException("Denied.", "SecurityError");
      },
    });
    expect(getConversations()).toEqual([]);
  });
});

describe("saveConversations", () => {
  test("tells subscribers, and hears saves from other tabs", () => {
    const listener = vi.fn();
    const unsubscribe = subscribe(listener);

    saveConversations([conversation("a")]);
    expect(listener).toHaveBeenCalledTimes(1);

    window.dispatchEvent(Object.assign(new Event("storage"), { key: KEY }));
    window.dispatchEvent(Object.assign(new Event("storage"), { key: "other" }));
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    saveConversations([]);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test("keeps the latest 50", () => {
    saveConversations(
      Array.from({ length: MAX_CONVERSATIONS + 5 }, (_, index) =>
        conversation(String(index)),
      ),
    );

    const kept = getConversations();
    expect(kept).toHaveLength(MAX_CONVERSATIONS);
    expect(kept.at(-1)?.id).toBe(String(MAX_CONVERSATIONS - 1));
  });

  test("keeps what storage had when the newest can't fit alone", () => {
    saveConversations([conversation("a"), conversation("b")]);
    const before = storage.items.get(KEY);
    const listener = vi.fn();
    subscribe(listener);
    vi.stubGlobal("localStorage", {
      ...storage,
      setItem: () => {
        throw new DOMException("Full.", "QuotaExceededError");
      },
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(
      saveConversations([conversation("long"), ...getConversations()]),
    ).toBe(false);

    expect(storage.items.get(KEY)).toBe(before);
    expect(getConversations().map(({ id }) => id)).toEqual(["a", "b"]);
    expect(listener).not.toHaveBeenCalled();
  });

  test("drops the oldest conversations when storage is full", () => {
    const list = ["a", "b", "c"].map((id) => conversation(id));
    storage = fakeStorage(JSON.stringify(list.slice(0, 2)).length);
    vi.stubGlobal("localStorage", storage);

    saveConversations(list);

    expect(getConversations().map(({ id }) => id)).toEqual(["a", "b"]);
  });
});

describe("upsert", () => {
  test("adds a conversation at the front, titled by its first question", () => {
    const list = upsert([conversation("old")], "new", [
      question("1", "  What is\n1234 * 5678?  "),
    ]);

    expect(list.map(({ id, title }) => [id, title])).toEqual([
      ["new", "What is 1234 * 5678?"],
      ["old", "Chat old"],
    ]);
  });

  test("moves a conversation to the front and keeps its title", () => {
    const messages = [question("1", "Something else entirely")];
    const list = upsert(
      [conversation("a"), conversation("b", "Refund limits")],
      "b",
      messages,
    );

    expect(list.map(({ id }) => id)).toEqual(["b", "a"]);
    expect(list[0]).toEqual({ id: "b", title: "Refund limits", messages });
  });
});

describe("titleOf", () => {
  test("cuts a long question at 60 characters", () => {
    const title = titleOf([question("1", "word ".repeat(30))]);
    expect(title).toHaveLength(60);
    expect(title.endsWith(" word…")).toBe(true);
  });

  test("names a conversation with no question yet", () => {
    expect(titleOf([])).toBe("New chat");
  });
});
