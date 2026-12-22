import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { MockLanguageModelV4 } from "ai/test";
import ffmpegStatic from "ffmpeg-static";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  askRecording,
  clock,
  describeFrames,
  duration,
  extractFrames,
  type Frame,
  pngWidth,
  splitPngs,
  summarize,
} from "@/lib/video";

type GenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;
type Prompt = Parameters<MockLanguageModelV4["doGenerate"]>[0]["prompt"];

const run = promisify(execFile);
let folder: string;
let pattern: string;
let wide: string;

// ffmpeg's own test pattern, encoded with a codec every build has.
async function testPattern(file: string, size: string, seconds: number) {
  await run(ffmpegStatic ?? "ffmpeg", [
    "-hide_banner",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    `testsrc=duration=${seconds}:size=${size}:rate=10`,
    "-c:v",
    "mpeg4",
    "-y",
    file,
  ]);
}

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "workbot-video-"));
  pattern = join(folder, "pattern.mp4");
  wide = join(folder, "wide.mp4");
  await testPattern(pattern, "320x240", 5);
  await testPattern(wide, "1600x900", 1);
});

afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

function reply(value: object | string): GenerateResult {
  return {
    content: [
      {
        type: "text",
        text: typeof value === "string" ? value : JSON.stringify(value),
      },
    ],
    finishReason: { unified: "stop", raw: undefined },
    usage: {
      inputTokens: {
        total: 100,
        noCache: 100,
        cacheRead: undefined,
        cacheWrite: undefined,
      },
      outputTokens: { total: 20, text: 20, reasoning: undefined },
    },
    warnings: [],
  };
}

function parts(prompt: Prompt) {
  const message = prompt.findLast((entry) => entry.role === "user");
  return message && Array.isArray(message.content) ? message.content : [];
}

// A PNG chunk: its length, type and data, with a CRC nobody checks.
function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([
    length,
    Buffer.from(type, "latin1"),
    data,
    Buffer.alloc(4),
  ]);
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe("extractFrames", () => {
  test("takes a frame every 2 seconds from 0, as whole PNGs", async () => {
    const frames = await extractFrames(pattern);

    expect(frames.map((frame) => frame.at)).toEqual([0, 2, 4]);
    for (const frame of frames) {
      expect(Buffer.from(frame.png.subarray(0, 8)).equals(SIGNATURE)).toBe(
        true,
      );
      expect(pngWidth(frame.png)).toBe(320);
    }
  });

  test("scales a recording 1600 pixels wide down to 1024", async () => {
    const [frame] = await extractFrames(wide);

    expect(pngWidth(frame.png)).toBe(1024);
  });

  test("takes a frame a second with every 1, up to the limit", async () => {
    const frames = await extractFrames(pattern, { every: 1, limit: 3 });

    expect(frames.map((frame) => frame.at)).toEqual([0, 1, 2]);
  });

  test("fails on a file that isn't a recording", async () => {
    const text = join(folder, "notes.mp4");
    await writeFile(text, "not a video");

    await expect(extractFrames(text)).rejects.toThrow(/ffmpeg couldn't read/);
  });
});

describe("duration", () => {
  test("reads the recording's length in seconds", async () => {
    expect(await duration(pattern)).toBeCloseTo(5, 1);
  });
});

describe("splitPngs", () => {
  test("cuts at each image's end, even where its data holds the signature", () => {
    const header = chunk("IHDR", Buffer.alloc(13));
    const first = Buffer.concat([
      SIGNATURE,
      header,
      chunk("IDAT", Buffer.concat([Buffer.from([1, 2]), SIGNATURE])),
      chunk("IEND", Buffer.alloc(0)),
    ]);
    const second = Buffer.concat([
      SIGNATURE,
      header,
      chunk("IEND", Buffer.alloc(0)),
    ]);

    const images = splitPngs(Buffer.concat([first, second]));

    expect(images.map((image) => image.length)).toEqual([
      first.length,
      second.length,
    ]);
  });
});

describe("describeFrames", () => {
  test("sends the frames a batch at a time, each after its time", async () => {
    const frames: Frame[] = [0, 2, 4, 6, 8].map((at) => ({
      at,
      png: new Uint8Array([0x89, 0x50, 0x4e, 0x47, at]),
    }));
    const model = new MockLanguageModelV4({
      doGenerate: [
        reply({
          frames: ["A desk.", "A person sits down.", "A laptop opens."],
        }),
        reply({ frames: ["Typing.", 'A login screen reads "Welcome".'] }),
      ],
    });

    const scenes = await describeFrames(frames, model, { batch: 3 });

    expect(scenes).toEqual([
      { at: 0, text: "A desk." },
      { at: 2, text: "A person sits down." },
      { at: 4, text: "A laptop opens." },
      { at: 6, text: "Typing." },
      { at: 8, text: 'A login screen reads "Welcome".' },
    ]);
    const first = parts(model.doGenerateCalls[0].prompt);
    expect(first.filter((part) => part.type === "file")).toHaveLength(3);
    expect(
      first.flatMap((part) => (part.type === "text" ? [part.text] : [])),
    ).toEqual([
      "3 frames follow, each after its time. Describe each one, in order.",
      "Frame at 0:00:",
      "Frame at 0:02:",
      "Frame at 0:04:",
    ]);
    expect(
      parts(model.doGenerateCalls[1].prompt).filter(
        (part) => part.type === "file",
      ),
    ).toHaveLength(2);
  });
});

describe("summarize and askRecording", () => {
  const scenes = [
    { at: 0, text: "A person walks into an office." },
    { at: 2, text: "The person sits at a desk." },
    { at: 4, text: "The person types on a laptop." },
  ];

  test("writes the timeline as time spans, from the frame notes", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        reply({
          spans: [
            { from: 0, to: 2, text: "A person walks into an office." },
            { from: 2, to: 5, text: "They sit at a desk and type." },
          ],
        }),
      ],
    });

    const timeline = await summarize(scenes, model, { seconds: 5 });

    expect(timeline).toBe(
      "0:00-0:02: A person walks into an office.\n0:02-0:05: They sit at a desk and type.",
    );
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).toContain("The recording ends at 0:05.");
    expect(prompt).toContain("0:02 The person sits at a desk.");
  });

  test("answers a question from the frame notes, with the time", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [reply(" The person starts typing at 0:04. ")],
    });

    const answer = await askRecording(
      scenes,
      "When does the typing start?",
      model,
    );

    expect(answer).toBe("The person starts typing at 0:04.");
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).toContain("0:04 The person types on a laptop.");
    expect(prompt).toContain("The question: When does the typing start?");
  });

  test("shows time as m:ss", () => {
    expect([0, 9.6, 75, 600].map(clock)).toEqual([
      "0:00",
      "0:10",
      "1:15",
      "10:00",
    ]);
  });
});
