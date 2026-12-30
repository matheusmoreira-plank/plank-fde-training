import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";

// A scripted model that streams, for the tests of a turn: each step a tool
// call or a reply's text, in turn.

type StreamResult = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>;
type StreamPart =
  StreamResult["stream"] extends ReadableStream<infer Part> ? Part : never;

const usage = {
  inputTokens: {
    total: 10,
    noCache: 10,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

const finish = (reason: "stop" | "tool-calls"): StreamPart => ({
  type: "finish",
  finishReason: { unified: reason, raw: undefined },
  usage,
});

export function toolStep(
  name: string,
  input: object,
  id = `call-${name}`,
): StreamResult {
  return {
    stream: simulateReadableStream({
      chunks: [
        {
          type: "tool-call",
          toolCallId: id,
          toolName: name,
          input: JSON.stringify(input),
        },
        finish("tool-calls"),
      ],
    }),
  };
}

export function textStep(text: string): StreamResult {
  return {
    stream: simulateReadableStream({
      chunks: [
        { type: "text-start", id: "text-1" },
        { type: "text-delta", id: "text-1", delta: text },
        { type: "text-end", id: "text-1" },
        finish("stop"),
      ],
    }),
  };
}

export function streamModel(...steps: StreamResult[]): MockLanguageModelV4 {
  return new MockLanguageModelV4({ doStream: steps });
}

// What the model was sent on each call, as text to search.
export const promptsOf = (model: MockLanguageModelV4) =>
  model.doStreamCalls.map((call) => JSON.stringify(call.prompt));
