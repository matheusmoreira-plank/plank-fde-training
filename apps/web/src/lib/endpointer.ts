// Decides when the caller has finished their turn. The recognizer settles
// speech at each pause, so a caller who stops for breath mid-report sends a
// final result with the report half said. The endpointer holds final results
// until the caller has been quiet for a moment, and any further speech,
// settled or not, keeps the turn open. Then it sends the whole turn at once.
// Hosted speech providers call this endpointing.
//
// While a segment is still in progress, the caller is still speaking, so the
// turn waits for it to settle, however slowly the recognizer gets there, up
// to a longer limit in case it never does.

export const ENDPOINT_MS = 1_200;
export const UNSETTLED_MS = 5_000;

export type Endpointer = {
  // A final result: held, and the wait starts again.
  final(text: string): void;
  // Speech still in progress, which keeps a held turn open until it settles.
  speaking(): void;
  // The words held so far.
  held(): string;
  // Sends what is held now, as when the caller types.
  flush(): void;
  // Drops what is held, as when the call ends.
  cancel(): void;
};

export function endpointer(
  send: (text: string) => void,
  wait = ENDPOINT_MS,
  unsettled = UNSETTLED_MS,
): Endpointer {
  let words = "";
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    const text = words;
    words = "";
    if (text) send(text);
  };
  const restart = (after: number) => {
    clearTimeout(timer);
    timer = setTimeout(flush, after);
  };

  return {
    final(text) {
      words = `${words} ${text}`.trim();
      restart(wait);
    },
    speaking() {
      if (words) restart(unsettled);
    },
    held: () => words,
    flush,
    cancel() {
      clearTimeout(timer);
      timer = undefined;
      words = "";
    },
  };
}
