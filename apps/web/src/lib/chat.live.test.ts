import { describe, expect, test } from "vitest";
import { streamChat } from "@/lib/chat";

// Calls the real API (pnpm test:live), on the route the live config gives the
// chat task: Claude Haiku 5.5, so the run costs well under a cent.

type Chunk = { type: string; [key: string]: unknown };

// The UI message stream's chunks, as useChat reads them.
async function chunksOf(response: Response): Promise<Chunk[]> {
  return (await response.text())
    .split("\n\n")
    .map((event) => event.replace(/^data: /, ""))
    .filter((data) => data && data !== "[DONE]")
    .map((data) => JSON.parse(data));
}

describe("web chat, live", () => {
  test("the stream holds the calculator call, its result and the answer", async () => {
    const result = await streamChat([
      {
        id: "m1",
        role: "user",
        parts: [{ type: "text", text: "What is 1234 * 5678?" }],
      },
    ]);
    if (!result.ok) throw new Error(result.error);

    const chunks = await chunksOf(result.response);
    const call = chunks.find(
      (chunk) =>
        chunk.type === "tool-input-available" &&
        chunk.toolName === "calculator",
    );
    const output = chunks.find(
      (chunk) =>
        chunk.type === "tool-output-available" &&
        chunk.toolCallId === call?.toolCallId,
    );
    const answer = chunks
      .filter((chunk) => chunk.type === "text-delta")
      .map((chunk) => chunk.delta)
      .join("");
    console.log(
      `tool call: calculator ${JSON.stringify(call?.input)} → ${output?.output}\nanswer: ${answer}`,
    );

    expect(output?.output).toBe("7006652");
    expect(answer.replaceAll(",", "")).toContain("7006652");
    expect(chunks.at(-1)).toMatchObject({ type: "finish" });
  });
});
