import { describe, expect, test } from "vitest";
import { IDLE, next, type Voice, type VoiceEvent } from "@/lib/voice-model";

function run(voice: Voice, ...events: VoiceEvent[]): Voice {
  return events.reduce(next, voice);
}

const speaking: Voice = {
  state: "speaking",
  turns: [
    { role: "caller", text: "The printer on the 2nd floor is jammed." },
    { role: "workbot", text: "Which office is it in?" },
  ],
  interim: "",
};

describe("next", () => {
  test("runs a full turn: the caller speaks, WorkBot thinks, answers and listens again", () => {
    const listening = next(IDLE, { type: "start" });
    expect(listening).toEqual({ state: "listening", turns: [], interim: "" });

    const partway = next(listening, {
      type: "heard",
      text: "The printer on",
      final: false,
    });
    expect(partway).toMatchObject({
      state: "listening",
      interim: "The printer on",
    });

    const thinking = next(partway, {
      type: "heard",
      text: " The printer on the 2nd floor is jammed. ",
      final: true,
    });
    expect(thinking).toEqual({
      state: "thinking",
      turns: [
        { role: "caller", text: "The printer on the 2nd floor is jammed." },
      ],
      interim: "",
    });

    const answered = next(thinking, {
      type: "reply",
      text: "Which office is it in?",
    });
    expect(answered).toEqual(speaking);

    expect(next(answered, { type: "spoken" })).toEqual({
      ...speaking,
      state: "listening",
    });
    // Stopping ends the call and keeps the transcript.
    expect(
      run(
        answered,
        { type: "spoken" },
        { type: "heard", text: "Lis", final: false },
        { type: "stop" },
      ),
    ).toEqual({ ...speaking, state: "idle", interim: "" });
  });

  test("stops speaking when the caller cuts in, and listens to what they say", () => {
    const cutIn = next(speaking, {
      type: "heard",
      text: "It's in Porto",
      final: false,
    });

    expect(cutIn).toEqual({
      state: "listening",
      turns: speaking.turns,
      interim: "It's in Porto",
    });
    // The caller's words become their turn once they settle.
    expect(
      next(cutIn, { type: "heard", text: "It's in Porto.", final: true }),
    ).toMatchObject({
      state: "thinking",
      turns: [...speaking.turns, { role: "caller", text: "It's in Porto." }],
    });
    // WorkBot's own line, heard back through the speakers, isn't a cut-in.
    expect(
      next(speaking, { type: "heard", text: "which office is", final: false }),
    ).toBe(speaking);
    expect(
      next(speaking, {
        type: "heard",
        text: "Which office is it in",
        final: true,
      }),
    ).toBe(speaking);
    // Typed words are the caller's, whatever they repeat.
    expect(
      next(speaking, { type: "heard", text: "it", final: true, typed: true }),
    ).toMatchObject({ state: "thinking" });
    // A recognizer that settles at once still interrupts.
    expect(
      next(speaking, { type: "heard", text: "Porto.", final: true }),
    ).toMatchObject({
      state: "thinking",
      turns: [...speaking.turns, { role: "caller", text: "Porto." }],
    });
  });

  test("ignores what doesn't fit the state: words while idle or thinking, and a reply or spoken out of turn", () => {
    const thinking = next(next(IDLE, { type: "start" }), {
      type: "heard",
      text: "The printer is jammed.",
      final: true,
    });
    const listening = next(IDLE, { type: "start" });

    expect(next(IDLE, { type: "heard", text: "Hello", final: true })).toBe(
      IDLE,
    );
    expect(next(thinking, { type: "heard", text: "Also", final: false })).toBe(
      thinking,
    );
    expect(next(thinking, { type: "heard", text: "Also.", final: true })).toBe(
      thinking,
    );
    expect(next(listening, { type: "reply", text: "Hi." })).toBe(listening);
    expect(next(listening, { type: "spoken" })).toBe(listening);
    expect(next(thinking, { type: "start" })).toBe(thinking);
    // A final transcript of nothing adds no turn.
    expect(next(listening, { type: "heard", text: "  ", final: true })).toEqual(
      listening,
    );
  });
});
