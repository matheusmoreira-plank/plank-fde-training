import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { query } from "@/lib/db";
import { PAGE_RULES, pagePrompt, streamPage } from "@/lib/generate";
import { createRequest } from "@/lib/requests";

type StreamResult = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>;
type StreamPart =
  StreamResult["stream"] extends ReadableStream<infer Part> ? Part : never;

const ROOT = '{"op":"add","path":"/root","value":"page"}';
const PAGE =
  '{"op":"add","path":"/elements/page","value":{"type":"Page","props":{"title":"Requests","description":null},"children":[]}}';

// A model that writes two patches, the second split across two deltas, as
// a real stream splits its text.
function patchModel() {
  const chunks: StreamPart[] = [
    { type: "text-start", id: "text-1" },
    { type: "text-delta", id: "text-1", delta: `${ROOT}\n` },
    { type: "text-delta", id: "text-1", delta: PAGE.slice(0, 40) },
    { type: "text-delta", id: "text-1", delta: `${PAGE.slice(40)}\n` },
    { type: "text-end", id: "text-1" },
    {
      type: "finish",
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: {
          total: 10,
          noCache: 10,
          cacheRead: undefined,
          cacheWrite: undefined,
        },
        outputTokens: { total: 5, text: 5, reasoning: undefined },
      },
    },
  ];
  return new MockLanguageModelV4({
    doStream: async () => ({ stream: simulateReadableStream({ chunks }) }),
  });
}

// Streams a page and reads it to the end, since the model is called as the
// stream is read.
async function generate(
  request: Parameters<typeof streamPage>[0],
  model: MockLanguageModelV4,
) {
  const result = await streamPage(request, { model });
  if (!result.ok) throw new Error(result.error);
  return result.response.text();
}

// The instructions and the user's text the model received.
function sent(model: MockLanguageModelV4) {
  const [call] = model.doStreamCalls;
  const system = call.prompt.find((message) => message.role === "system");
  const user = call.prompt.find((message) => message.role === "user");
  const text =
    user?.role === "user"
      ? user.content.map((part) => (part.type === "text" ? part.text : ""))
      : [];
  return {
    instructions: system?.role === "system" ? system.content : "",
    prompt: text.join(""),
  };
}

const onScreen = {
  root: "page",
  elements: {
    page: {
      type: "Page",
      props: { title: "Requests", description: null },
      children: ["chart"],
    },
    chart: {
      type: "BarChart",
      props: { title: "By team", bars: [], unit: null },
      children: [],
    },
  },
};

beforeEach(async () => {
  await query("delete from requests");
});

describe("streamPage", () => {
  test("streams the model's patches as plain text, line by line", async () => {
    const model = patchModel();

    const result = await streamPage({ prompt: "A dashboard" }, { model });
    if (!result.ok) throw new Error(result.error);

    expect(result.response.headers.get("content-type")).toBe(
      "text/plain; charset=utf-8",
    );
    const lines = (await result.response.text()).trim().split("\n");
    expect(lines).toEqual([ROOT, PAGE]);
    expect(JSON.parse(lines[0])).toEqual({
      op: "add",
      path: "/root",
      value: "page",
    });
  });

  test("puts the catalog, WorkBot's rules and the live numbers in the instructions", async () => {
    await createRequest({
      title: "Replace the third-floor printer",
      team: "operations",
      priority: "urgent",
    });
    const model = patchModel();

    await generate({ prompt: "A dashboard of the requests" }, model);

    const { instructions, prompt } = sent(model);
    expect(instructions).toContain("You are WorkBot's page builder.");
    expect(instructions).toContain("AVAILABLE COMPONENTS (22)");
    expect(instructions).toContain("submit_request");
    for (const rule of PAGE_RULES) expect(instructions).toContain(rule);
    expect(instructions).toContain("never invent figures");
    expect(instructions).toContain(
      '"total":1,"byStatus":{"open":1,"in_progress":0,"done":0}',
    );
    expect(instructions).toContain('"title":"Replace the third-floor printer"');
    // The data stays out of the user's message, and nothing is stored at
    // OpenAI.
    expect(prompt).not.toContain("third-floor");
    expect(model.doStreamCalls[0].providerOptions).toEqual({
      openai: { store: false },
    });
    expect(prompt).toContain("A dashboard of the requests");
  });

  test("sends the page on screen with an edit, so the model changes it", async () => {
    const model = patchModel();

    await generate(
      { prompt: "Make the chart a pie", currentSpec: onScreen },
      model,
    );

    const { instructions, prompt } = sent(model);
    expect(prompt).toContain("CURRENT UI STATE");
    expect(prompt).toContain('"type": "BarChart"');
    expect(prompt).toContain("USER REQUEST: Make the chart a pie");
    expect(prompt).toContain("Output ONLY the JSON Patch lines");
    // The page comes from the browser, so it goes in the user's message, not
    // in the instructions.
    expect(instructions).not.toContain('"type": "BarChart"');
  });

  test("treats the empty spec the browser sends for a fresh page as no page", () => {
    expect(pagePrompt("A timeline", { root: "", elements: {} })).toBe(
      pagePrompt("A timeline"),
    );
    expect(pagePrompt("A timeline")).not.toContain("CURRENT UI STATE");
  });

  test("answers 503 when the provider has no key, before reading the data", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("CHAT_PROVIDER", "");
    vi.resetModules();
    const fresh = await import("@/lib/generate");

    const result = await fresh.streamPage({ prompt: "A dashboard" });

    expect(result).toEqual({
      ok: false,
      status: 503,
      error: "The chat runs on Anthropic, and ANTHROPIC_API_KEY isn't set.",
    });
    vi.unstubAllEnvs();
  });
});
