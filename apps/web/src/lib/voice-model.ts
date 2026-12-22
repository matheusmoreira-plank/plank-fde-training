// The voice line's conversation as data, apart from any microphone or
// speaker. A call is harder than a chat, because the caller and WorkBot can
// both speak at once, so its rules live in one pure reducer, which a test
// can drive on its own. The component (src/components/organisms/voice-line.tsx)
// is the only place that touches the browser's speech services, and it
// follows the state: it listens while listening, asks the server while
// thinking and speaks while speaking.

export const VOICE_STATES = [
  "idle",
  "listening",
  "thinking",
  "speaking",
] as const;
export type VoiceState = (typeof VOICE_STATES)[number];

export type Turn = { role: "caller" | "workbot"; text: string };

export type Voice = {
  state: VoiceState;
  turns: Turn[];
  // The caller's words so far, before the recognizer settles on them.
  interim: string;
};

export type VoiceEvent =
  | { type: "start" }
  | { type: "stop" }
  // What the recognizer heard; final once it has settled on the words.
  // Typed words come as heard too, and are never an echo.
  | { type: "heard"; text: string; final: boolean; typed?: boolean }
  | { type: "reply"; text: string }
  | { type: "spoken" };

export const IDLE: Voice = { state: "idle", turns: [], interim: "" };

function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
}

// Through a laptop's speakers, the microphone hears WorkBot too. Words that
// only repeat the line WorkBot is speaking are its own voice, not the caller
// cutting in.
export function isEcho(heard: string, line: string): boolean {
  const spoken = new Set(words(line));
  return words(heard).every((word) => spoken.has(word));
}

// A final transcript becomes the caller's turn, for WorkBot to answer.
function callerSaid(voice: Voice, text: string): Voice {
  const said = text.trim();
  if (!said) return { ...voice, state: "listening", interim: "" };
  return {
    state: "thinking",
    turns: [...voice.turns, { role: "caller", text: said }],
    interim: "",
  };
}

export function next(voice: Voice, event: VoiceEvent): Voice {
  switch (event.type) {
    // A new call starts with a clean transcript.
    case "start":
      return voice.state === "idle" ? { ...IDLE, state: "listening" } : voice;
    case "stop":
      return { ...voice, state: "idle", interim: "" };
    case "heard":
      // The interruption: the caller speaks while WorkBot does, so WorkBot
      // stops and listens. Leaving speaking is what cancels the speech.
      if (voice.state === "speaking") {
        if (
          !event.typed &&
          isEcho(event.text, voice.turns.at(-1)?.text ?? "")
        ) {
          return voice;
        }
        return event.final
          ? callerSaid(voice, event.text)
          : { ...voice, state: "listening", interim: event.text };
      }
      // While idle there is no call. While thinking, WorkBot is already
      // answering what the caller said, and a second transcript would start
      // a second answer alongside it.
      if (voice.state !== "listening") return voice;
      return event.final
        ? callerSaid(voice, event.text)
        : { ...voice, interim: event.text };
    case "reply":
      if (voice.state !== "thinking") return voice;
      return {
        state: "speaking",
        turns: [...voice.turns, { role: "workbot", text: event.text }],
        interim: "",
      };
    case "spoken":
      return voice.state === "speaking"
        ? { ...voice, state: "listening" }
        : voice;
  }
}
