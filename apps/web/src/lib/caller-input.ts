import { echoGuard } from "@/lib/echo-guard";
import { endpointer } from "@/lib/endpointer";
import type { VoiceEvent } from "@/lib/voice-model";

// What the caller says, from the recognizer's results to the reducer's
// events. Three rules sit between them:
//
// - WorkBot's own voice, heard back through the speakers, is dropped
//   (src/lib/echo-guard.ts).
// - Speech heard while WorkBot thinks is dropped, as the reducer says, and so
//   is the rest of each segment it began, even once WorkBot answers.
// - The caller's turn goes once they pause (src/lib/endpointer.ts). Until
//   then their words show as interim text, which is also what cuts in while
//   WorkBot speaks.
//
// It holds no browser objects, so a test can drive it on its own clock.

export type CallerInput = {
  // A recognizer result, with its segment.
  heard(text: string, final: boolean, segment: string): void;
  // Typed words, which end the turn at once.
  typed(text: string): void;
  // WorkBot starts, and stops, speaking a line.
  speaking(line: string): void;
  stopped(): void;
  // WorkBot starts, and stops, thinking.
  thinking(on: boolean): void;
  // The call ends: nothing held is sent.
  cancel(): void;
};

export function callerInput(
  dispatch: (event: VoiceEvent) => void,
  now: () => number = Date.now,
): CallerInput {
  const echo = echoGuard(now);
  const turn = endpointer((text) =>
    dispatch({ type: "heard", text, final: true }),
  );
  const dropped = new Set<string>();
  let thinking = false;

  return {
    heard(text, final, segment) {
      if (thinking) dropped.add(segment);
      if (dropped.has(segment) || echo.isEcho(segment, text, final)) return;
      if (final) turn.final(text);
      else turn.speaking();
      dispatch({
        type: "heard",
        text: final ? turn.held() : `${turn.held()} ${text}`.trim(),
        final: false,
      });
    },
    typed(text) {
      turn.final(text);
      turn.flush();
    },
    speaking: (line) => echo.speaking(line),
    stopped: () => echo.stopped(),
    thinking(on) {
      thinking = on;
      // The turn is sent, so nothing held from before goes with a later one.
      if (on) turn.cancel();
    },
    cancel: () => turn.cancel(),
  };
}
