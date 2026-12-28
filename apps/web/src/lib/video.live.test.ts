import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import ffmpegStatic from "ffmpeg-static";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { modelFor } from "@/lib/routing";
import {
  askRecording,
  describeFrames,
  duration,
  extractFrames,
  summarize,
} from "@/lib/video";

// The real pipeline (pnpm test:live), on the small model, Claude Haiku 5.5.
// It needs the Chrome installed on this machine, which draws 3 labeled
// scenes, and ffmpeg, which stitches them into a recording that shows each
// one for 3 seconds.

const SCENES = [
  { label: "SCENE 1: The loading dock door is open", color: "#1f3a6b" },
  { label: "SCENE 2: The label printer shows ERROR 42", color: "#7a1f1f" },
  { label: "SCENE 3: A forklift waits by bay 7", color: "#1f6b3a" },
];

const run = promisify(execFile);
let folder: string;
let recording: string;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "workbot-recording-"));
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 720 },
    });
    for (const [index, scene] of SCENES.entries()) {
      await page.setContent(
        `<body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:${scene.color};color:#fff;font:bold 56px Arial,sans-serif;text-align:center;padding:40px;box-sizing:border-box">${scene.label}</body>`,
      );
      await page.screenshot({ path: join(folder, `scene${index + 1}.png`) });
    }
  } finally {
    await browser.close();
  }
  recording = join(folder, "walk.mp4");
  await run(ffmpegStatic ?? "ffmpeg", [
    "-hide_banner",
    "-loglevel",
    "error",
    "-framerate",
    "1/3",
    "-i",
    join(folder, "scene%d.png"),
    "-c:v",
    "mpeg4",
    "-r",
    "10",
    "-y",
    recording,
  ]);
}, 60_000);

afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe("video, live", () => {
  test("reads each scene's label, writes a timeline from 0:00 and answers which scene said what", async () => {
    const reader = modelFor("read");
    const seconds = await duration(recording);
    const frames = await extractFrames(recording);
    const scenes = await describeFrames(frames, reader);
    const timeline = await summarize(scenes, modelFor("summarize"), {
      seconds,
    });
    const answer = await askRecording(
      scenes,
      "What did the second scene say?",
      reader,
    );
    console.info({ seconds, scenes, timeline, answer });

    expect(seconds).toBeCloseTo(9, 0);
    expect(frames.map((frame) => frame.at)).toEqual([0, 2, 4, 6, 8]);
    const seen = scenes
      .map((scene) => scene.text)
      .join("\n")
      .toLowerCase();
    expect(seen).toContain("loading dock");
    expect(seen).toContain("error 42");
    expect(seen).toContain("bay 7");
    expect(timeline).toMatch(/^0:00-\d:\d\d: /);
    expect(timeline.split("\n").length).toBeGreaterThanOrEqual(3);
    expect(answer).toMatch(/ERROR 42/i);
    expect(answer).toMatch(/0:0[3-5]/);
  });
});
