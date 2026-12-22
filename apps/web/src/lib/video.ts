import { spawn } from "node:child_process";
import { generateText, type LanguageModel, Output } from "ai";
import ffmpegStatic from "ffmpeg-static";
import { z } from "zod";

// WorkBot reads a recording as a vision model can: as still frames. ffmpeg
// takes a frame every few seconds, the model describes the frames a batch at
// a time, and a second call writes a timeline from the descriptions. Later
// questions are answered from those frame notes, not the frames, which takes
// one text call instead of another pass over the images. WorkBot keeps no
// transcript of the audio, which would need a hosted speech-to-text provider.

// The ffmpeg that ffmpeg-static's install downloaded for this machine, or one
// on the PATH.
const FFMPEG = ffmpegStatic ?? "ffmpeg";

// A frame, at its time in seconds, as a PNG.
export type Frame = { at: number; png: Uint8Array };
// What the model saw in a frame, at its time in seconds.
export type Scene = { at: number; text: string };

// The widest a frame is, whatever the recording's size, which bounds what a
// frame costs in memory and in the request.
export const MAX_WIDTH = 1024;
export const DEFAULT_EVERY = 2;
// 3 minutes at a frame every 2 seconds, which is 12 calls at 8 per batch.
export const MAX_FRAMES = 90;
export const DEFAULT_BATCH = 8;

// m:ss, the way a timeline reads.
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

// m:ss, with tenths when the time falls between seconds, such as 0:00.5, so
// frames taken every half second keep their own times.
export function stamp(seconds: number): string {
  const tenths = Math.max(0, Math.round(seconds * 10));
  const whole = Math.floor(tenths / 10);
  const minutes = `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
  return tenths % 10 ? `${minutes}.${tenths % 10}` : minutes;
}

// Runs ffmpeg and returns what it wrote to standard output and standard
// error, whatever its exit code; `ok` says whether it exited with 0.
function run(
  args: string[],
): Promise<{ ok: boolean; stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, ["-nostdin", ...args], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("error", reject);
    child.on("close", (code) =>
      resolve({
        ok: code === 0,
        stdout: Buffer.concat(out),
        stderr: Buffer.concat(err).toString("utf8"),
      }),
    );
  });
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Cuts ffmpeg's stream of PNGs into whole images. Each PNG starts with the
// same 8-byte signature and ends with its IEND chunk, so the stream is read
// chunk by chunk: a chunk's length says where it ends, and a signature that
// happens to sit inside image data can't cut a frame in two.
export function splitPngs(stream: Buffer): Uint8Array[] {
  const images: Uint8Array[] = [];
  let start = 0;
  while (start + SIGNATURE.length <= stream.length) {
    if (!stream.subarray(start, start + SIGNATURE.length).equals(SIGNATURE)) {
      throw new Error(
        `ffmpeg wrote something other than a PNG at byte ${start}.`,
      );
    }
    let offset = start + SIGNATURE.length;
    for (;;) {
      if (offset + 12 > stream.length) {
        throw new Error("ffmpeg's last frame was cut short.");
      }
      const length = stream.readUInt32BE(offset);
      const type = stream.toString("latin1", offset + 4, offset + 8);
      offset += 12 + length;
      if (type === "IEND") break;
    }
    images.push(new Uint8Array(stream.subarray(start, offset)));
    start = offset;
  }
  return images;
}

// A PNG's width, from its IHDR chunk, which always comes first.
export function pngWidth(png: Uint8Array): number {
  return Buffer.from(png).readUInt32BE(16);
}

// The interval that keeps a whole recording within `limit` frames: `every`
// seconds, or longer for a long recording, so the frames cover all of it
// rather than its first minutes.
export function frameInterval(
  seconds: number,
  every = DEFAULT_EVERY,
  limit = MAX_FRAMES,
): number {
  return Math.max(every, Math.ceil((seconds / limit) * 10) / 10);
}

// Takes the first frame of each `every` seconds, from 0, at most `limit` of
// them, each scaled down to at most MAX_WIDTH pixels wide. The select filter
// keeps a frame whose time starts a new interval, so each frame is labeled
// with its own time, which showinfo reports, and a clip shorter than the
// interval still gives its first frame. ffmpeg's fps filter would round to
// a later frame than its label. image2pipe writes the frames as PNGs to
// standard output, so no frame touches the disk.
export async function extractFrames(
  file: string,
  { every = DEFAULT_EVERY, limit = MAX_FRAMES } = {},
): Promise<Frame[]> {
  const { ok, stdout, stderr } = await run([
    "-hide_banner",
    "-nostats",
    "-loglevel",
    "info",
    "-i",
    file,
    "-vf",
    `select='isnan(prev_selected_t)+gt(floor(t/${every}),floor(prev_selected_t/${every}))',showinfo,scale='min(${MAX_WIDTH},iw)':-2`,
    "-fps_mode",
    "vfr",
    "-frames:v",
    String(limit),
    "-f",
    "image2pipe",
    "-vcodec",
    "png",
    "-",
  ]);
  if (!ok) {
    const reason = stderr
      .trim()
      .split("\n")
      .filter((line) => !line.includes("showinfo"))
      .at(-1);
    throw new Error(
      `ffmpeg couldn't read ${file}: ${reason ?? "no reason given"}`,
    );
  }
  const times = [...stderr.matchAll(/showinfo.*?pts_time:\s*(-?[\d.]+)/g)].map(
    ([, time]) => Math.max(0, Math.round(Number(time) * 100) / 100),
  );
  return splitPngs(stdout).map((png, index) => ({
    at: times[index] ?? index * every,
    png,
  }));
}

// A time ffmpeg prints, HH:MM:SS.ss, in seconds.
function seconds(hours: string, minutes: string, rest: string): number {
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(rest);
}

// The recording's length in seconds, from the Duration line ffmpeg prints
// when it opens a file. A recording with none, such as a WebM from the
// browser's MediaRecorder, which writes as it records, is read through, its
// video copied without decoding, and its last timestamp is the length.
export async function duration(file: string): Promise<number> {
  const opened = await run(["-hide_banner", "-i", file]);
  const header = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(opened.stderr);
  if (header) return seconds(header[1], header[2], header[3]);

  const { stderr } = await run([
    "-hide_banner",
    "-i",
    file,
    "-map",
    "0:v:0",
    "-c",
    "copy",
    "-f",
    "null",
    "-",
  ]);
  const times = [...stderr.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
  const last = times.at(-1);
  if (!last) throw new Error(`${file} has no duration ffmpeg can read.`);
  return seconds(last[1], last[2], last[3]);
}

const DESCRIBE_INSTRUCTIONS = `You describe frames taken from a work recording, such as a screen recording or a video of an office, for a timeline. For each frame, in order, write one or two sentences on what it shows: the people and what they're doing, the place, the screen and any text you can read on it word for word. Describe only what you see; don't guess at what happened between frames.`;

// Sends the frames to the model `batch` at a time, each after a text part
// with its time, and returns what it saw in each one.
export async function describeFrames(
  frames: readonly Frame[],
  model: LanguageModel,
  { batch = DEFAULT_BATCH } = {},
): Promise<Scene[]> {
  const scenes: Scene[] = [];
  for (let first = 0; first < frames.length; first += batch) {
    const group = frames.slice(first, first + batch);
    const { output } = await generateText({
      model,
      instructions: DESCRIBE_INSTRUCTIONS,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `${group.length} frames follow, each after its time. Describe each one, in order.`,
            },
            ...group.flatMap((frame) => [
              { type: "text" as const, text: `Frame at ${stamp(frame.at)}:` },
              {
                type: "file" as const,
                mediaType: "image/png",
                data: frame.png,
              },
            ]),
          ],
        },
      ],
      output: Output.object({
        schema: z.object({
          frames: z
            .array(z.string())
            .describe("One description per frame, in the order they came."),
        }),
      }),
      maxOutputTokens: 2_000,
      // Nothing is stored at OpenAI, as with the chat.
      providerOptions: { openai: { store: false } },
    });
    // A description per frame, in order; a frame the model skipped gets none.
    group.forEach((frame, index) =>
      scenes.push({ at: frame.at, text: output.frames[index]?.trim() ?? "" }),
    );
  }
  return scenes;
}

function notes(scenes: readonly Scene[]): string {
  return scenes
    .map((scene) => `${stamp(scene.at)} ${scene.text || "(no description)"}`)
    .join("\n");
}

const SUMMARIZE_INSTRUCTIONS = `You write the timeline of a recording from notes on its frames, each at its time. Write one span per stretch of time that shows one thing, merging consecutive frames that show the same thing, and describe it in one sentence. The spans run in order from the first frame's time, without gaps, and the last one ends at the recording's end.`;

// Room for a span per scene, each a sentence with its times, since a
// recording that changes at every frame has as many spans as frames.
export function summaryBudget(scenes: number): number {
  return Math.min(32_000, 500 + scenes * 150);
}

// Writes the timeline, one line per span, such as "0:00-0:15: A person sits
// at a desk.", merging consecutive frames that show the same thing.
export async function summarize(
  scenes: readonly Scene[],
  model: LanguageModel,
  { seconds }: { seconds?: number } = {},
): Promise<string> {
  if (scenes.length === 0) return "";
  const end = seconds ?? scenes[scenes.length - 1].at;
  const { output } = await generateText({
    model,
    instructions: SUMMARIZE_INSTRUCTIONS,
    prompt: `The recording ends at ${stamp(end)}. Its frame notes:\n${notes(scenes)}`,
    output: Output.object({
      schema: z.object({
        spans: z.array(
          z.object({
            from: z.number().describe("Where the span starts, in seconds"),
            to: z.number().describe("Where the span ends, in seconds"),
            text: z.string(),
          }),
        ),
      }),
    }),
    maxOutputTokens: summaryBudget(scenes.length),
    providerOptions: { openai: { store: false } },
  });
  return output.spans
    .map((span) => `${stamp(span.from)}-${stamp(span.to)}: ${span.text.trim()}`)
    .join("\n");
}

const ASK_INSTRUCTIONS = `You answer a question about a recording from notes on its frames, each at its time. Answer in one to three sentences from the notes alone, and give the time, as m:ss, where the notes show it. When the notes don't show it, say so.`;

// Answers a question about the recording from its frame notes.
export async function askRecording(
  scenes: readonly Scene[],
  question: string,
  model: LanguageModel,
): Promise<string> {
  const { text } = await generateText({
    model,
    instructions: ASK_INSTRUCTIONS,
    prompt: `The frame notes:\n${notes(scenes)}\n\nThe question: ${question}`,
    maxOutputTokens: 500,
    providerOptions: { openai: { store: false } },
  });
  return text.trim();
}
