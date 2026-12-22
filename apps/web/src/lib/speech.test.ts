import { afterEach, describe, expect, test, vi } from "vitest";
import { webSpeechListener } from "@/lib/speech";

type Result = { transcript: string; isFinal: boolean };

// A stand-in for Chrome's recognizer, which the test drives by hand.
class FakeRecognition {
  static made: FakeRecognition[] = [];
  continuous = false;
  interimResults = false;
  lang = "";
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = 0;
  aborted = false;
  constructor() {
    FakeRecognition.made.push(this);
  }
  start() {
    this.started += 1;
  }
  abort() {
    this.aborted = true;
  }
  // Delivers results from `from` on, as one event.
  results(from: number, ...results: Result[]) {
    const list = results.map((result) =>
      Object.assign([{ transcript: result.transcript }], {
        isFinal: result.isFinal,
      }),
    );
    this.onresult?.({
      resultIndex: from,
      results: [...Array<unknown>(from), ...list],
    });
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeRecognition.made = [];
});

describe("webSpeechListener", () => {
  test("is missing where the browser has no speech recognition", () => {
    expect(webSpeechListener()).toBeUndefined();
  });

  test("hears each segment apart, under its own name, final or not", () => {
    vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
    const heard = vi.fn();
    const listener = webSpeechListener();

    listener?.start(heard);
    const [recognition] = FakeRecognition.made;
    expect(recognition).toMatchObject({
      continuous: true,
      interimResults: true,
      started: 1,
    });
    recognition.results(0, { transcript: "The printer", isFinal: false });
    recognition.results(
      0,
      { transcript: "The printer on the 2nd floor jams.", isFinal: true },
      { transcript: " It's in Lisbon.", isFinal: true },
      { transcript: "We print", isFinal: false },
    );

    expect(heard.mock.calls).toEqual([
      ["The printer", false, "1:0"],
      ["The printer on the 2nd floor jams.", true, "1:0"],
      [" It's in Lisbon.", true, "1:1"],
      ["We print", false, "1:2"],
    ]);
  });

  test("starts again when Chrome ends the recognition, until the call stops", () => {
    vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
    const heard = vi.fn();
    const failed = vi.fn();
    const listener = webSpeechListener();

    listener?.start(heard, failed);
    FakeRecognition.made[0].onend?.();
    expect(FakeRecognition.made).toHaveLength(2);
    // A new recognition names its segments apart from the last one's.
    FakeRecognition.made[1].results(0, { transcript: "Hello", isFinal: true });
    expect(heard).toHaveBeenLastCalledWith("Hello", true, "2:0");
    // Silence goes on; a refused microphone ends listening.
    FakeRecognition.made[1].onerror?.({ error: "no-speech" });
    expect(failed).not.toHaveBeenCalled();
    FakeRecognition.made[1].onerror?.({ error: "not-allowed" });
    expect(failed).toHaveBeenCalledWith("not-allowed");
    FakeRecognition.made[1].onend?.();
    expect(FakeRecognition.made).toHaveLength(2);

    listener?.start(heard);
    listener?.stop();
    expect(FakeRecognition.made[2].aborted).toBe(true);
    FakeRecognition.made[2].onend?.();
    expect(FakeRecognition.made).toHaveLength(3);
  });
});
