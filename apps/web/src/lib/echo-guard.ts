// Tells WorkBot's own voice, heard back through a laptop's speakers, from the
// caller cutting in. The words alone can't: a caller answering "the second
// floor" to "Is it on the second floor or the third?" uses only WorkBot's
// words. So the guard also asks when the words came. The recognizer hears
// speech in segments, and only a segment that began while WorkBot was
// speaking can be its echo, even when its final result arrives after the
// line ends. Such a segment is an echo when its words are mostly words WorkBot
// had spoken by then, estimated from the time since the line began.
//
// The recognizer can also hold a short echo until the line has ended, and
// deliver its first result a moment later. A segment that first shows up
// then is an echo only when it repeats most of the line, so a caller's short
// answer in its words still counts.

// About how fast a line is spoken, and a word's worth of margin.
const CHARACTERS_PER_SECOND = 16;
const MARGIN = 10;
// The share of heard words that must be WorkBot's, which leaves room for a
// word the recognizer got wrong.
const ECHO_SHARE = 0.8;
// How long after a line a late echo can first show up, and how much of the
// line it must repeat.
const LATE_MS = 1_500;
const LATE_COVERAGE = 0.6;

function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
}

export type EchoGuard = {
  // WorkBot starts speaking a line.
  speaking(line: string): void;
  // WorkBot stops, at the line's end or cut off.
  stopped(): void;
  // Whether a recognizer result is WorkBot's own voice.
  isEcho(segment: string, text: string): boolean;
};

// One line WorkBot spoke: its words, when it began and when it stopped.
type Spoken = { line: string; started: number; ended?: number };

export function echoGuard(now: () => number = Date.now): EchoGuard {
  let current: Spoken | undefined;
  // Each segment seen so far, with the line it began under, and whether it
  // began during the line or just after. A segment keeps its line, even once
  // WorkBot moves on to the next one.
  const segments = new Map<
    string,
    { spoken: Spoken; late: boolean } | undefined
  >();

  return {
    speaking(text) {
      current = { line: text, started: now() };
    },
    stopped() {
      if (current) current.ended ??= now();
    },
    isEcho(segment, text) {
      if (!segments.has(segment)) {
        const during = current && current.ended === undefined;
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
      const { spoken, late } = tracked;
      const heard = words(text);
      if (!late) {
        if (heard.length === 0) return true;
        const elapsed = ((spoken.ended ?? now()) - spoken.started) / 1000;
        const said = new Set(
          words(
            spoken.line.slice(
              0,
              Math.ceil(elapsed * CHARACTERS_PER_SECOND) + MARGIN,
            ),
          ),
        );
        const repeated = heard.filter((word) => said.has(word)).length;
        return repeated / heard.length >= ECHO_SHARE;
      }
      const ofLine = new Set(words(spoken.line));
      const repeated = heard.filter((word) => ofLine.has(word));
      return (
        heard.length > 0 &&
        repeated.length / heard.length >= ECHO_SHARE &&
        new Set(repeated).size / ofLine.size >= LATE_COVERAGE
      );
    },
  };
}
