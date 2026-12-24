import { beforeEach, describe, expect, test, vi } from "vitest";
import { runWatch } from "@/app/admin/traces/actions";
import { inngest } from "@/inngest/client";

// No engine runs in the tests, so the client's send is a spy.
const send = vi.spyOn(inngest, "send");

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({ ids: [] });
});

describe("runWatch", () => {
  test("sends the event the watch starts on, and says so", async () => {
    const state = await runWatch();

    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: "watch/requested", data: {} }),
    );
    expect(state).toEqual({
      done: "The check is running; any alert shows up below.",
      at: expect.any(Number),
    });
  });

  test("says when the engine can't be told", async () => {
    send.mockRejectedValue(new Error("fetch failed"));

    expect(await runWatch()).toEqual({
      error: "WorkBot couldn't start the check: fetch failed",
    });
  });
});
