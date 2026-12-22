import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { endpointer } from "@/lib/endpointer";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("endpointer", () => {
  test("sends a turn once the caller has been quiet for the wait", () => {
    const send = vi.fn();
    const turn = endpointer(send, 1_000);

    turn.final("The printer on the 2nd floor jams.");
    vi.advanceTimersByTime(999);
    expect(send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    expect(send).toHaveBeenCalledExactlyOnceWith(
      "The printer on the 2nd floor jams.",
    );
    expect(turn.held()).toBe("");
  });

  test("keeps the turn open while the caller goes on, and sends it whole", () => {
    const send = vi.fn();
    const turn = endpointer(send, 1_000);

    turn.final("The printer on the 2nd floor jams.");
    vi.advanceTimersByTime(800);
    // The caller goes on after a breath.
    turn.speaking();
    vi.advanceTimersByTime(800);
    turn.final("It's in Lisbon.");
    expect(turn.held()).toBe(
      "The printer on the 2nd floor jams. It's in Lisbon.",
    );
    vi.advanceTimersByTime(999);
    expect(send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    expect(send).toHaveBeenCalledExactlyOnceWith(
      "The printer on the 2nd floor jams. It's in Lisbon.",
    );
  });

  test("waits for a segment in progress to settle, however long it takes", () => {
    const send = vi.fn();
    const turn = endpointer(send, 1_000, 5_000);

    turn.final("The printer on the 2nd floor jams.");
    vi.advanceTimersByTime(500);
    turn.speaking();
    // The recognizer is slow to settle what the caller says next.
    vi.advanceTimersByTime(3_000);
    expect(send).not.toHaveBeenCalled();
    turn.final("It's in Lisbon.");
    vi.advanceTimersByTime(1_000);

    expect(send).toHaveBeenCalledExactlyOnceWith(
      "The printer on the 2nd floor jams. It's in Lisbon.",
    );
  });

  test("sends a held turn whose next segment never settles, after the longer limit", () => {
    const send = vi.fn();
    const turn = endpointer(send, 1_000, 5_000);

    turn.final("The printer jams.");
    turn.speaking();
    vi.advanceTimersByTime(4_999);
    expect(send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    expect(send).toHaveBeenCalledExactlyOnceWith("The printer jams.");
  });

  test("sends a turn at once when it reaches the length limit, cut at a word", () => {
    const send = vi.fn();
    const turn = endpointer(send, 1_000, 5_000, 20);

    turn.final("The printer jams on");
    expect(send).not.toHaveBeenCalled();
    turn.final("every single page.");

    expect(send).toHaveBeenCalledExactlyOnceWith("The printer jams on");
    expect(turn.held()).toBe("");
  });

  test("sends what it holds at once on flush, and drops it on cancel", () => {
    const send = vi.fn();
    const turn = endpointer(send, 1_000);

    turn.final("It jams.");
    turn.flush();
    expect(send).toHaveBeenCalledExactlyOnceWith("It jams.");
    // Nothing held: a flush or speech sends nothing.
    turn.flush();
    turn.speaking();
    vi.advanceTimersByTime(2_000);
    expect(send).toHaveBeenCalledOnce();

    turn.final("Never sent.");
    turn.cancel();
    vi.advanceTimersByTime(2_000);
    expect(send).toHaveBeenCalledOnce();
  });
});
