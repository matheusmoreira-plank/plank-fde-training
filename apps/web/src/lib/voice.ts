import { generateText, type LanguageModel, Output } from "ai";
import { z } from "zod";
import { customer } from "@/lib/customer";
import { intake } from "@/lib/intake";
import { TEAM_LABELS, type WorkRequest } from "@/lib/request-model";
import type { Turn } from "@/lib/voice-model";

// WorkBot's side of a call on the voice line (/voice). Each turn, the small
// model reads the call so far and says the next line, a question while it
// needs a detail, or that it knows enough. Then Day 12's intake files the
// request from the call, and WorkBot's last line says where it went. A line
// is spoken whole, so it stays short.

export const MAX_LINE = 300;
// WorkBot asks at most this many questions in a call, then files what it has.
export const MAX_QUESTIONS = 2;

// The assistant's name, from the customer's configuration
// (content/customer.json).
const ASSISTANT = customer.assistant;

const VOICE_INSTRUCTIONS = `You answer ${ASSISTANT}'s support voice line for the company's employees. A caller reports a problem out loud, and ${ASSISTANT} files it as a work request for the team that owns it. Your words are spoken, so say one or two short sentences, at most ${MAX_LINE} characters, in plain words: no lists, no markdown, no links and no emoji.

Each turn, decide whether you know enough to file the request: what is broken or needed, where, and how badly it blocks work. When you do, set done to true. When you don't, set done to false and ask one question, for the most important detail still missing. Ask at most ${MAX_QUESTIONS} questions in the whole call.

Never promise a fix, a time or an outcome; the team that owns the request decides. Don't name a team or say what you'll file: ${ASSISTANT} says both once the request is filed. Never ask for a password or other secret.`;

const lineSchema = z.object({
  say: z
    .string()
    .trim()
    .min(1)
    .describe(
      `${ASSISTANT}'s next line: one question, at most ${MAX_LINE} characters, or a short acknowledgement when done.`,
    ),
  done: z
    .boolean()
    .describe("true when the call says what is wrong, where, and how badly."),
});

export type VoiceTurnResult = {
  say: string;
  done: boolean;
  // The request the call filed, on its last turn.
  request?: WorkRequest;
};

export class VoiceFilingError extends Error {}

function transcript(turns: readonly Turn[]): string {
  return turns
    .map(
      (turn) =>
        `${turn.role === "caller" ? "Caller" : ASSISTANT}: ${turn.text}`,
    )
    .join("\n");
}

// A line the model wrote too long is cut at its last sentence that fits.
function fit(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= MAX_LINE) return line;
  const cut = line.slice(0, MAX_LINE);
  // A sentence ending on the limit has its space just past `cut`.
  const end = Math.max(
    ...[". ", "! ", "? "].map((mark) => line.lastIndexOf(mark, MAX_LINE - 1)),
  );
  return end > 0 ? cut.slice(0, end + 1) : `${cut.slice(0, MAX_LINE - 1)}…`;
}

export async function voiceTurn(
  turns: readonly Turn[],
  model: LanguageModel,
): Promise<VoiceTurnResult> {
  // After its last question's answer, WorkBot files what it has.
  const asked = turns.filter((turn) => turn.role === "workbot").length;
  if (asked < MAX_QUESTIONS) {
    const { output } = await generateText({
      model,
      instructions: VOICE_INSTRUCTIONS,
      prompt: `The call so far:\n${transcript(turns)}\n\nWhat does ${ASSISTANT} say next?`,
      output: Output.object({ schema: lineSchema }),
      maxOutputTokens: 500,
      // Nothing is stored at OpenAI, as with the chat.
      providerOptions: { openai: { store: false } },
    });
    if (!output.done) return { say: fit(output.say), done: false };
  }

  const result = await intake(
    `A call to ${ASSISTANT}'s support voice line, as it was transcribed:\n\n${transcript(turns)}`,
    model,
  );
  if (!result.ok) {
    throw new VoiceFilingError(
      `The call couldn't be filed: ${Object.keys(result.errors).join(", ")} didn't pass.`,
    );
  }
  const { request } = result;
  return {
    say: fit(
      `Thanks. I've filed this for the ${TEAM_LABELS[request.team]} team as "${request.title}". They'll follow up on it.`,
    ),
    done: true,
    request,
  };
}
