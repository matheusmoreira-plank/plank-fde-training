// The voice line's ears and voice, each behind an interface of 2 methods, so
// a hosted provider can replace either one without touching the call. The
// browser's own services fill them here: the Web Speech API's recognizer and
// its speech synthesis. Deepgram, fed by MediaRecorder's chunks over a
// WebSocket, could be a Listener, and Cartesia or ElevenLabs, played through
// the Web Audio API, a Speaker. These run in the browser only.

export type Listener = {
  // Calls `heard` with each result's text, whether it is final, and its
  // segment, a stretch of speech that ends in one final result, until stop.
  // It calls `failed` when listening can't go on, such as when the
  // microphone is refused.
  start(
    heard: (text: string, final: boolean, segment: string) => void,
    failed?: (reason: string) => void,
  ): void;
  stop(): void;
};

export type Speaker = {
  // Resolves once the line is spoken, or cut off by stop.
  speak(text: string): Promise<void>;
  stop(): void;
};

// The part of the Web Speech API's recognizer used here, which TypeScript's
// DOM types don't include. Chrome names it webkitSpeechRecognition.
type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult:
    | ((event: {
        resultIndex: number;
        results: ArrayLike<
          ArrayLike<{ transcript: string }> & { isFinal: boolean }
        >;
      }) => void)
    | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
};

type RecognitionConstructor = new () => Recognition;

// Errors a call goes on after: a stretch of silence, and the abort that
// stop() causes.
const PASSING = new Set(["no-speech", "aborted"]);

export function webSpeechListener(): Listener | undefined {
  const scope = globalThis as typeof globalThis & {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  const Constructor = scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
  if (!Constructor) return undefined;
  let recognition: Recognition | undefined;
  let running = false;
  // Each recognition numbers its results from 0, so a segment is named by
  // both.
  let sessions = 0;

  return {
    start(heard, failed) {
      running = true;
      const listen = () => {
        const current = new Constructor();
        const session = ++sessions;
        current.continuous = true;
        current.interimResults = true;
        current.lang = "en-US";
        // One event can settle more than one segment. They're one turn, so
        // they go as one final result, named by the first, before the
        // segments still in progress.
        current.onresult = (event) => {
          const finals: string[] = [];
          let first = "";
          const interim: [string, string][] = [];
          for (
            let index = event.resultIndex;
            index < event.results.length;
            index++
          ) {
            const result = event.results[index];
            const segment = `${session}:${index}`;
            if (result.isFinal) {
              finals.push(result[0].transcript.trim());
              first ||= segment;
            } else {
              interim.push([result[0].transcript, segment]);
            }
          }
          if (finals.length > 0) heard(finals.join(" "), true, first);
          for (const [text, segment] of interim) heard(text, false, segment);
        };
        current.onerror = (event) => {
          if (PASSING.has(event.error)) return;
          running = false;
          failed?.(event.error);
        };
        // Chrome ends a continuous recognition on its own after a while, so
        // it starts again until the call stops.
        current.onend = () => {
          if (running && recognition === current) listen();
        };
        recognition = current;
        current.start();
      };
      listen();
    },
    stop() {
      running = false;
      recognition?.abort();
      recognition = undefined;
    },
  };
}

// Chrome doesn't always fire an utterance's end event, so a timer sized to
// the text resolves the wait as well: about 12 characters a second, plus a
// margin.
function longestSpeech(text: string): number {
  return 3_000 + text.length * 80;
}

export function webSpeechSpeaker(): Speaker | undefined {
  if (
    typeof speechSynthesis === "undefined" ||
    typeof SpeechSynthesisUtterance === "undefined"
  ) {
    return undefined;
  }
  return {
    speak(text) {
      return new Promise((resolve) => {
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = "en-US";
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(done, longestSpeech(text));
        // cancel() fires error on the utterance it cuts off, which resolves
        // the wait too.
        utterance.onend = done;
        utterance.onerror = done;
        speechSynthesis.speak(utterance);
      });
    },
    stop() {
      speechSynthesis.cancel();
    },
  };
}
