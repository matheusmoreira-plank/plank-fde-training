// Tells WorkBot's own voice, heard back through a laptop's speakers, from the
// caller cutting in. The words alone can't: a caller answering "the second
// floor" to "Is it on the second floor or the third?" uses only WorkBot's
// words. So the guard also asks when the words came, and how much of the
// line they repeat.
//
// The recognizer hears speech in segments, each ending in one final result.
// Only a segment that began while WorkBot was speaking, or that first shows
// up just after, since the recognizer can hold a short echo until the line
// ends, can be its echo. Then:
//
// - An interim result is an echo when its words are mostly ones WorkBot had
//   said by then, estimated from the time since the line began, so WorkBot
//   doesn't cut itself off. A caller's short answer in the line's words waits
//   for its final result.
// - A final result is an echo only when it repeats most of one of the line's
//   sentences, as an echo does, sentence by sentence when the recognizer
//   settles them apart. A short answer in the line's words gets through.
//
// A segment keeps the line it began under, even once WorkBot moves on.

// About how fast a line is spoken, and a word's worth of margin.
const CHARACTERS_PER_SECOND = 16;
const MARGIN = 10;
// The share of heard words that must be WorkBot's, which leaves room for a
// word the recognizer got wrong.
const ECHO_SHARE = 0.8;
// How much of a sentence's words an echo's final result repeats.
const ECHO_COVERAGE = 0.6;
// How long after a line a held-back echo can first show up.
const LATE_MS = 1_500;

function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
}

export type EchoGuard = {
  // WorkBot starts speaking a line.
  speaking(line: string): void;
  // WorkBot stops, at the line's end or cut off.
  stopped(): void;
  // Whether a recognizer result is WorkBot's own voice.
  isEcho(segment: string, text: string, final: boolean): boolean;
};

// One line WorkBot spoke: its words, when it began and when it stopped.
type Spoken = { line: string; started: number; ended?: number };

export function echoGuard(now: () => number = Date.now): EchoGuard {
  let current: Spoken | undefined;
  // Each segment seen so far, with the line it began under, and whether it
  // began during the line or just after.
  const segments = new Map<
    string,
    { spoken: Spoken; late: boolean } | undefined
  >();

  // The share of the heard words found in a set of the line's words.
  const share = (heard: string[], of: Set<string>) =>
    heard.filter((word) => of.has(word)).length / heard.length;

  return {
    speaking(text) {
      current = { line: text, started: now() };
    },
    stopped() {
      if (current) current.ended ??= now();
    },
    isEcho(segment, text, final) {
      if (!segments.has(segment)) {
        const during = current !== undefined && current.ended === undefined;
        const after =
          current?.ended !== undefined && now() - current.ended <= LATE_MS;
        segments.set(
          segment,
          current && (during || after)
            ? { spoken: current, late: !during }
            : undefined,
        );
      }
      const tracked = segments.get(segment);
      if (!tracked) return false;
      const heard = words(text);
      if (heard.length === 0) return true;
      const { spoken, late } = tracked;
      const line = new Set(words(spoken.line));

      if (final || late) {
        const repeated = new Set(heard.filter((word) => line.has(word)));
        const sentences = spoken.line
          .split(/[.!?]+/)
          .map((sentence) => new Set(words(sentence)))
          .filter((sentence) => sentence.size > 0);
        return (
          share(heard, line) >= ECHO_SHARE &&
          sentences.some(
            (sentence) =>
              [...sentence].filter((word) => repeated.has(word)).length /
                sentence.size >=
              ECHO_COVERAGE,
          )
        );
      }
      const elapsed = ((spoken.ended ?? now()) - spoken.started) / 1000;
      const said = new Set(
        words(
          spoken.line.slice(
            0,
            Math.ceil(elapsed * CHARACTERS_PER_SECOND) + MARGIN,
          ),
        ),
      );
      return share(heard, said) >= ECHO_SHARE;
    },
  };
}
