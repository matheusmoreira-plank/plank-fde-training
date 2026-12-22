// Tells WorkBot's own voice, heard back through a laptop's speakers, from the
// caller cutting in. The words alone can't: a caller answering "the second
// floor" to "Is it on the second floor or the third?" uses only WorkBot's
// words. So the guard also asks when the words came. The recognizer hears
// speech in segments, and only a segment that began while WorkBot was
// speaking can be its echo, even when its final result arrives after the
// line ends. Such a segment is an echo when its words are mostly words WorkBot
// had spoken by then, estimated from the time since the line began.

// About how fast a line is spoken, and a word's worth of margin.
const CHARACTERS_PER_SECOND = 16;
const MARGIN = 10;
// The share of heard words that must be WorkBot's, which leaves room for a
// word the recognizer got wrong.
const ECHO_SHARE = 0.8;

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
  // The segments seen so far, and those that began while WorkBot spoke.
  const seen = new Set<string>();
  const suspect = new Set<string>();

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
      }
      if (!suspect.has(segment)) return false;
      const elapsed = ((ended ?? now()) - started) / 1000;
      const spoken = new Set(
        words(
          line.slice(0, Math.ceil(elapsed * CHARACTERS_PER_SECOND) + MARGIN),
        ),
      );
      const heard = words(text);
      if (heard.length === 0) return true;
      const repeated = heard.filter((word) => spoken.has(word)).length;
      return repeated / heard.length >= ECHO_SHARE;
    },
  };
}
