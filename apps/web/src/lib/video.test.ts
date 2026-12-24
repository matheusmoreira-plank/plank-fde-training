import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { inflateSync } from "node:zlib";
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
  frameInterval,
  pngWidth,
  splitPngs,
  stamp,
  summarize,
  summaryBudget,
} from "@/lib/video";

type GenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;
type Prompt = Parameters<MockLanguageModelV4["doGenerate"]>[0]["prompt"];

const run = promisify(execFile);
let folder: string;
let pattern: string;
let wide: string;
let colors: string;
let short: string;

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
  // Red for half a second, green from 0.5 to 2.5 and blue to 5, at 10
  // frames a second, so a frame taken late shows the wrong color.
  colors = join(folder, "colors.mp4");
  await run(ffmpegStatic ?? "ffmpeg", [
    ...["-hide_banner", "-loglevel", "error"],
    ...["-f", "lavfi", "-i", "color=c=red:s=64x48:r=10:d=0.5"],
    ...["-f", "lavfi", "-i", "color=c=green:s=64x48:r=10:d=2"],
    ...["-f", "lavfi", "-i", "color=c=blue:s=64x48:r=10:d=2.5"],
    ...["-filter_complex", "[0][1][2]concat=n=3:v=1[v]", "-map", "[v]"],
    ...["-c:v", "mpeg4", "-q:v", "2", "-y", colors],
  ]);
  short = join(folder, "short.mp4");
  await testPattern(short, "320x240", 0.4);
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

// The color of a PNG's first pixel. Whatever filter its first row has, the
// first pixel is stored as it is, since there is nothing left of or above it.
function firstPixel(png: Uint8Array): string {
  const bytes = Buffer.from(png);
  const data: Buffer[] = [];
  for (let offset = 8; offset < bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    if (bytes.toString("latin1", offset + 4, offset + 8) === "IDAT") {
      data.push(bytes.subarray(offset + 8, offset + 8 + length));
    }
    offset += 12 + length;
  }
  const [, red, green, blue] = inflateSync(Buffer.concat(data));
  return red > 200
    ? "red"
    : green > 100
      ? "green"
      : blue > 200
        ? "blue"
        : `${red},${green},${blue}`;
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

  test("labels each frame with its own time, so it shows what was on screen then", async () => {
    const frames = await extractFrames(colors);

    expect(frames.map((frame) => [frame.at, firstPixel(frame.png)])).toEqual([
      [0, "red"],
      [2, "green"],
      [4, "blue"],
    ]);
  });

  test("takes the first frame of a clip shorter than the interval", async () => {
    const frames = await extractFrames(short);

    expect(frames.map((frame) => frame.at)).toEqual([0]);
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

describe("frameInterval", () => {
  test("keeps the interval asked for, or stretches it so the frames cover the whole recording", () => {
    expect(frameInterval(120, 2, 90)).toBe(2);
    expect(frameInterval(180, 2, 90)).toBe(2);
    expect(frameInterval(181, 2, 90)).toBe(2.1);
    expect(frameInterval(3_600, 2, 90)).toBe(40);
    expect(frameInterval(10, 1, 90)).toBe(1);
  });
});

describe("duration", () => {
  test("reads the recording's length in seconds", async () => {
    expect(await duration(pattern)).toBeCloseTo(5, 1);
  });

  test("reads the length of a WebM written as it recorded, with no Duration", async () => {
    // Written to a pipe, as MediaRecorder writes, so ffmpeg can't go back
    // and put the length in the header.
    const { stdout } = await run(
      ffmpegStatic ?? "ffmpeg",
      [
        ...["-hide_banner", "-loglevel", "error", "-f", "lavfi"],
        ...["-i", "testsrc=duration=3:size=160x120:rate=10"],
        ...["-c:v", "libvpx", "-f", "webm", "pipe:1"],
      ],
      { encoding: "buffer", maxBuffer: 10_000_000 },
    );
    const webm = join(folder, "recorded.webm");
    await writeFile(webm, stdout);

    expect(await duration(webm)).toBeCloseTo(3, 0);
  });

  test("fails on a file with no recording in it", async () => {
    const text = join(folder, "notes.txt");
    await writeFile(text, "not a video");

    await expect(duration(text)).rejects.toThrow("has no duration");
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

  test("shows time as m:ss, and with tenths where a frame falls between seconds", () => {
    expect([0, 9.6, 75, 600].map(clock)).toEqual([
      "0:00",
      "0:10",
      "1:15",
      "10:00",
    ]);
    expect([0, 0.5, 1, 75.25].map(stamp)).toEqual([
      "0:00",
      "0:00.5",
      "0:01",
      "1:15.3",
    ]);
  });

  test("keeps half-second frames apart in the notes and the timeline", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        reply({ spans: [{ from: 0, to: 0.4, text: "A test pattern." }] }),
      ],
    });
    const halves = [
      { at: 0, text: "A test pattern." },
      { at: 0.5, text: "The same pattern." },
    ];

    const timeline = await summarize(halves, model, { seconds: 0.4 });

    expect(timeline).toBe("0:00-0:00.4: A test pattern.");
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).toContain("The recording ends at 0:00.4.");
    expect(prompt).toContain("0:00.5 The same pattern.");
  });

  test("sorts the spans, and clamps their times to the recording", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        reply({
          spans: [
            { from: 10, to: 20, text: "B" },
            { from: 0, to: 10, text: "A" },
            { from: 12, to: 11, text: "C" },
            { from: -3, to: 2, text: "D" },
          ],
        }),
      ],
    });

    const timeline = await summarize(scenes, model, { seconds: 15 });

    expect(timeline).toBe(
      "0:00-0:10: A\n0:00-0:02: D\n0:10-0:15: B\n0:12-0:12: C",
    );
  });

  test("gives the timeline room for a span per scene", async () => {
    const many = Array.from({ length: 90 }, (_, index) => ({
      at: index * 2,
      text: `Scene ${index + 1}.`,
    }));
    const model = new MockLanguageModelV4({
      doGenerate: [reply({ spans: [] })],
    });

    await summarize(many, model, { seconds: 180 });

    expect(model.doGenerateCalls[0].maxOutputTokens).toBe(summaryBudget(90));
    expect(summaryBudget(90)).toBeGreaterThanOrEqual(90 * 150);
  });
});
