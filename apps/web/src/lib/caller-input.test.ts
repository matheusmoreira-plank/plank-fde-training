import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { callerInput } from "@/lib/caller-input";
import type { VoiceEvent } from "@/lib/voice-model";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function input() {
  const events: VoiceEvent[] = [];
  const caller = callerInput((event) => events.push(event), Date.now);
  const finals = () =>
    events.flatMap((event) =>
      event.type === "heard" && event.final ? [event.text] : [],
    );
  return { caller, events, finals };
}

describe("callerInput", () => {
  test("shows the caller's words as they speak, and sends the turn once they pause", () => {
    const { caller, events, finals } = input();

    caller.heard("The printer", false, "1:0");
    caller.heard("The printer jams.", true, "1:0");
    caller.heard("It's in", false, "1:1");
    caller.heard("It's in Lisbon.", true, "1:1");

    expect(events.map((event) => event.type === "heard" && event.text)).toEqual(
      [
        "The printer",
        "The printer jams.",
        "The printer jams. It's in",
        "The printer jams. It's in Lisbon.",
      ],
    );
    expect(finals()).toEqual([]);
    vi.advanceTimersByTime(1_200);
    expect(finals()).toEqual(["The printer jams. It's in Lisbon."]);
  });

  test("drops a segment heard while WorkBot thinks, even its results after the answer", () => {
    const { caller, events, finals } = input();
    caller.heard("The printer jams.", true, "1:0");
    vi.advanceTimersByTime(1_200);
    const sent = events.length;

    caller.thinking(true);
    caller.heard("Also the", false, "1:1");
    caller.thinking(false);
    caller.speaking("Which office is it in?");
    caller.heard("Also the scanner.", true, "1:1");
    vi.advanceTimersByTime(1_200);

    expect(events).toHaveLength(sent);
    expect(finals()).toEqual(["The printer jams."]);
    // A new segment after the answer is the caller's.
    vi.advanceTimersByTime(2_000);
    caller.stopped();
    vi.advanceTimersByTime(2_000);
    caller.heard("Lisbon.", true, "1:2");
    vi.advanceTimersByTime(1_200);
    expect(finals()).toEqual(["The printer jams.", "Lisbon."]);
  });

  test("drops WorkBot's echo, and lets a cut-in through", () => {
    const { caller, events, finals } = input();
    caller.speaking("Which office is that printer in?");

    vi.advanceTimersByTime(800);
    caller.heard("which office", false, "1:0");
    expect(events).toEqual([]);
    caller.heard("Lisbon", false, "1:1");
    expect(events).toEqual([{ type: "heard", text: "Lisbon", final: false }]);
    caller.stopped();
    caller.heard("Lisbon.", true, "1:1");
    vi.advanceTimersByTime(1_200);
    expect(finals()).toEqual(["Lisbon."]);
  });

  test("sends typed words at once, with any speech held for the turn, and nothing after a cancel", () => {
    const { caller, finals } = input();

    caller.heard("The printer jams.", true, "1:0");
    caller.typed("It's in Lisbon.");
    expect(finals()).toEqual(["The printer jams. It's in Lisbon."]);

    caller.heard("Never sent.", true, "1:1");
    caller.cancel();
    vi.advanceTimersByTime(5_000);
    expect(finals()).toHaveLength(1);
  });
});
