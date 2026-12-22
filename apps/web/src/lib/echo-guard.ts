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

export function echoGuard(now: () => number = Date.now): EchoGuard {
  let line = "";
  let started = 0;
  let ended: number | undefined;
  // The segments seen so far, those that began while WorkBot spoke, and
  // those that first showed up just after.
  const seen = new Set<string>();
  const suspect = new Set<string>();
  const late = new Set<string>();

  return {
    speaking(text) {
      line = text;
      started = now();
      ended = undefined;
    },
    stopped() {
      ended ??= now();
    },
    isEcho(segment, text) {
      if (!seen.has(segment)) {
        seen.add(segment);
        if (line && ended === undefined) suspect.add(segment);
        else if (line && ended !== undefined && now() - ended <= LATE_MS) {
          late.add(segment);
        }
      }
      const heard = words(text);
      if (suspect.has(segment)) {
        if (heard.length === 0) return true;
        const elapsed = ((ended ?? now()) - started) / 1000;
        const spoken = new Set(
          words(
            line.slice(0, Math.ceil(elapsed * CHARACTERS_PER_SECOND) + MARGIN),
          ),
        );
        const repeated = heard.filter((word) => spoken.has(word)).length;
        return repeated / heard.length >= ECHO_SHARE;
      }
      if (late.has(segment)) {
        const said = words(line);
        const ofLine = new Set(said);
        const repeated = heard.filter((word) => ofLine.has(word)).length;
        const covered = new Set(heard.filter((word) => ofLine.has(word)));
        return (
          heard.length > 0 &&
          repeated / heard.length >= ECHO_SHARE &&
          covered.size / new Set(said).size >= LATE_COVERAGE
        );
      }
      return false;
    },
  };
}
